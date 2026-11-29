import express from "express";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = Number(process.env.PORT || 10000);
const dataFile = path.join(__dirname, "data", "snapshot.json");
const b2Env = {
  endpoint: process.env.B2_ENDPOINT?.trim(),
  region: process.env.B2_REGION?.trim(),
  bucket: process.env.B2_BUCKET?.trim(),
  keyId: process.env.B2_KEY_ID?.trim(),
  applicationKey: process.env.B2_APPLICATION_KEY?.trim(),
};
const missingB2 = Object.entries(b2Env)
  .filter(([, value]) => !value)
  .map(([name]) => ({ endpoint: "B2_ENDPOINT", region: "B2_REGION", bucket: "B2_BUCKET", keyId: "B2_KEY_ID", applicationKey: "B2_APPLICATION_KEY" })[name]);
const hasAnyB2 = Object.values(b2Env).some(Boolean);
if (hasAnyB2 && missingB2.length) {
  throw new Error(`Incomplete Backblaze B2 configuration. Missing: ${missingB2.join(", ")}`);
}

const b2 = missingB2.length === 0
  ? new S3Client({
      endpoint: b2Env.endpoint,
      region: b2Env.region,
      credentials: { accessKeyId: b2Env.keyId, secretAccessKey: b2Env.applicationKey },
      ...(process.env.B2_FORCE_PATH_STYLE === "true" ? { forcePathStyle: true } : {}),
    })
  : null;
const isProduction = process.env.NODE_ENV === "production" || Boolean(process.env.RENDER_SERVICE_ID);
const storageMode = b2 ? "backblaze-b2" : isProduction ? "unconfigured" : "local-json";

app.use((req, res, next) => {
  const allowedOrigin = process.env.ALLOWED_ORIGIN || req.headers.origin || "*";
  res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Airavoto-API-Key");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));

const hashKey = (value) => crypto.createHash("sha256").update(String(value || "")).digest("hex");
const safeString = (value, fallback = "") => typeof value === "string" ? value : fallback;
const boundedText = (value, limit = 180) => (typeof value === "string" || typeof value === "number") ? String(value).trim().slice(0, limit) : "";
const safeList = (value, limit = 80) => Array.isArray(value) ? value.slice(0, limit).map((item) => boundedText(item, 100)).filter(Boolean) : [];
function sanitizeStaff(value) {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const cleanRows = (rows, fields, limit) => Array.isArray(rows) ? rows.slice(0, limit).filter((item) => item && typeof item === "object" && !Array.isArray(item)).map((item) => Object.fromEntries(fields.map((field) => [field, item[field] === null && /clockOutAt|checkOutAt|outAt|endTime/.test(field) ? null : boundedText(item[field], field === "details" || field === "description" ? 500 : 180)]).filter(([, text]) => text !== ""))) : [];
  const permissions = input.permissions && typeof input.permissions === "object" && !Array.isArray(input.permissions) ? input.permissions : {};
  return {
    attendance: cleanRows(input.attendance, ["id", "staffId", "name", "staffName", "fullName", "username", "role", "position", "clockInAt", "checkInAt", "inAt", "startTime", "clockOutAt", "checkOutAt", "outAt", "endTime", "status"], 500),
    activity: cleanRows(input.activity, ["id", "staffId", "staffName", "fullName", "name", "username", "userId", "role", "action", "event", "type", "details", "description", "entity", "createdAt", "timestamp", "at"], 1000),
    permissions: { onShift: safeList(permissions.onShift || permissions.on_shift), offShift: safeList(permissions.offShift || permissions.off_shift) },
  };
}
const objectKeyFor = (apiKey) => `snapshots/${hashKey(apiKey)}.json`;

async function ensureStore() {
  if (!b2 && storageMode === "local-json") await fs.mkdir(path.dirname(dataFile), { recursive: true });
}

function requireStorage(res) {
  if (storageMode === "unconfigured") {
    res.status(503).json({ message: "Cloud storage is not configured. Add the Backblaze B2 settings to the Render service." });
    return false;
  }
  return true;
}

async function saveSnapshot(apiKey, snapshot) {
  const record = { snapshot, updatedAt: new Date().toISOString() };
  if (b2) {
    await b2.send(new PutObjectCommand({
      Bucket: b2Env.bucket,
      Key: objectKeyFor(apiKey),
      Body: JSON.stringify(record),
      ContentType: "application/json",
      CacheControl: "no-store",
    }));
    return record;
  }
  let store = {};
  try { store = JSON.parse(await fs.readFile(dataFile, "utf8")); } catch {}
  store[hashKey(apiKey)] = record;
  await fs.writeFile(dataFile, JSON.stringify(store, null, 2));
  return record;
}

async function readSnapshot(apiKey) {
  if (b2) {
    try {
      const result = await b2.send(new GetObjectCommand({ Bucket: b2Env.bucket, Key: objectKeyFor(apiKey) }));
      const text = await result.Body.transformToString();
      return JSON.parse(text);
    } catch (error) {
      const errorCodes = [error?.name, error?.Code, error?.code].filter((code) => typeof code === "string");
      if (errorCodes.some((code) => ["NoSuchKey", "NoSuchObject", "NotFound"].includes(code))) return null;
      throw error;
    }
  }
  try {
    const store = JSON.parse(await fs.readFile(dataFile, "utf8"));
    return store[hashKey(apiKey)] || null;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function getApiKey(req) {
  return safeString(req.get("x-airavoto-api-key")) || safeString(req.body?.apiKey) || safeString(req.query?.apiKey);
}

function logStorageError(event, error) {
  // Never serialize SDK errors or request objects; only log non-secret error identifiers.
  console.error(event, { name: safeString(error?.name, "Error"), code: safeString(error?.Code || error?.code) });
}

function storageErrorMessage(error, operation) {
  const errorCodes = [error?.name, error?.Code, error?.code].filter((code) => typeof code === "string");
  if (errorCodes.includes("NoSuchBucket")) return "Backblaze could not find the configured bucket. Check B2_BUCKET, the bucket region, and the application key's bucket scope.";
  if (errorCodes.includes("InvalidAccessKeyId")) return "Backblaze rejected the configured key ID. Verify B2_KEY_ID and B2_APPLICATION_KEY are the matching active pair.";
  if (errorCodes.includes("SignatureDoesNotMatch")) return "Backblaze rejected the request signature. Verify the B2 key pair, endpoint, and region.";
  if (errorCodes.includes("AccessDenied")) return "Backblaze denied access. Verify the application key has the required access to the selected bucket.";
  return operation === "store" ? "Cloud snapshot could not be stored" : "Cloud snapshot could not be read";
}

app.get("/api/health", (_req, res) => res.json({
  ok: true,
  service: "airavoto-owner-dashboard",
  storage: storageMode,
  storageReady: storageMode !== "unconfigured",
  now: new Date().toISOString(),
}));

app.post("/api/sync", async (req, res) => {
  const apiKey = getApiKey(req);
  if (apiKey.length < 24) return res.status(401).json({ message: "A valid Airavoto cloud API key is required" });
  if (!requireStorage(res)) return;
  const payload = req.body?.snapshot;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return res.status(400).json({ message: "snapshot is required" });
  const snapshot = {
    cafe: payload.cafe || { name: "Airavoto Gaming" },
    totals: payload.totals || {},
    active: payload.active || {},
    inventory: payload.inventory || {},
    membershipMetrics: payload.membershipMetrics || {},
    retention: payload.retention || {},
    categoryMetrics: payload.categoryMetrics || {},
    staff: sanitizeStaff(payload.staff),
    syncedAt: new Date().toISOString(),
    source: "Airavoto Gaming POS",
  };
  try {
    const record = await saveSnapshot(apiKey, snapshot);
    res.json({ ok: true, syncedAt: snapshot.syncedAt, updatedAt: record.updatedAt });
  } catch (error) {
    logStorageError("sync failed", error);
    res.status(500).json({ message: storageErrorMessage(error, "store") });
  }
});

app.get("/api/dashboard", async (req, res) => {
  const apiKey = getApiKey(req);
  if (apiKey.length < 24) return res.status(401).json({ message: "Enter the API key from POS Settings" });
  if (!requireStorage(res)) return;
  try {
    const record = await readSnapshot(apiKey);
    if (!record) return res.status(404).json({ message: "No POS sync found for this API key" });
    res.json(record);
  } catch (error) {
    logStorageError("dashboard read failed", error);
    res.status(500).json({ message: storageErrorMessage(error, "read") });
  }
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

await ensureStore();
app.listen(port, "0.0.0.0", () => console.log(`Airavoto Owner Dashboard listening on ${port}; storage=${storageMode}`));
