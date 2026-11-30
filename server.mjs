import express from "express";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { createB2AccountStore, createMemoryAccountStore } from "./lib/account-store.mjs";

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
if (hasAnyB2 && missingB2.length) throw new Error(`Incomplete Backblaze B2 configuration. Missing: ${missingB2.join(", ")}`);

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
const sessionSecret = process.env.OWNER_SESSION_SECRET?.trim() || "";
const testAccountStore = process.env.OWNER_TEST_MODE === "true";
const accountStorageMode = testAccountStore ? "test-memory" : b2 ? "backblaze-b2" : !isProduction ? "memory" : "unconfigured";
let accountStore = testAccountStore || (!isProduction && !b2)
  ? createMemoryAccountStore()
  : b2 && sessionSecret.length >= 32
    ? createB2AccountStore({ client: b2, bucket: b2Env.bucket, secret: sessionSecret })
    : null;
const SESSION_COOKIE = "airavoto_owner_session";
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const scrypt = promisify(crypto.scrypt);

if (accountStore) {
  try { await accountStore.initialize(); }
  catch (error) {
    console.error("owner account database initialization failed", { name: error?.name || "Error", code: error?.code || "" });
    await accountStore.close().catch(() => {});
    accountStore = null;
    // Keep public health and POS snapshot APIs available; account operations fail closed.
  }
}

app.use((req, res, next) => {
  const allowedOrigin = process.env.ALLOWED_ORIGIN || req.headers.origin || "*";
  res.setHeader("Access-Control-Allow-Origin", allowedOrigin);
  res.setHeader("Vary", "Origin");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Airavoto-API-Key");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public")));
const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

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
    res.status(503).json({ message: "Cloud snapshot storage is not configured. Add the existing Backblaze B2 settings to the Render service." });
    return false;
  }
  return true;
}

function requireAccountServices(res) {
  if (!accountStore || sessionSecret.length < 32) {
    res.status(503).json({ message: "Owner accounts are not ready. Configure Backblaze B2 and a stable OWNER_SESSION_SECRET of at least 32 characters." });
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
  return readSnapshotByHash(hashKey(apiKey));
}

async function readSnapshotByHash(digest) {
  if (b2) {
    try {
      const result = await b2.send(new GetObjectCommand({ Bucket: b2Env.bucket, Key: `snapshots/${digest}.json` }));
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
    return store[digest] || null;
  } catch (error) {
    if (error?.code === "ENOENT") return null;
    throw error;
  }
}

function getApiKey(req) {
  return safeString(req.get("x-airavoto-api-key")) || safeString(req.body?.apiKey) || safeString(req.query?.apiKey);
}

function logStorageError(event, error) {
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

function safeUsername(value) { return boundedText(value, 254).toLowerCase(); }
function validEmail(value) { return value.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }
function validUsername(value) { return value.length >= 3 && value.length <= 32 && /^[a-z0-9][a-z0-9._-]*[a-z0-9]$/.test(value); }
function validLoginUsername(value) { return validUsername(value) || validEmail(value); }
function accountUsername(account) { return safeUsername(account?.username || account?.email); }
function validPassword(value) { return typeof value === "string" && value.length >= 12 && value.length <= 128; }
function signSession(accountId, expiresAt, sessionVersion) { return crypto.createHmac("sha256", sessionSecret).update(`${accountId}.${expiresAt}.${sessionVersion}`).digest("base64url"); }
function sessionCookie(value, maxAge) {
  const secure = isProduction ? "; Secure" : "";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}
function clearSessionCookie(res) { res.setHeader("Set-Cookie", sessionCookie("", 0)); }
function readCookie(req, name) {
  const entry = safeString(req.headers.cookie).split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`));
  return entry ? decodeURIComponent(entry.slice(name.length + 1)) : "";
}
function verifiedSession(req) {
  const parts = readCookie(req, SESSION_COOKIE).split(".");
  if (parts.length !== 4) return null;
  const [accountId, expiresText, versionText, signature] = parts;
  const expiresAt = Number(expiresText);
  const sessionVersion = Number(versionText);
  if (!accountId || !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || !Number.isSafeInteger(sessionVersion) || sessionVersion < 0) return null;
  const expected = Buffer.from(signSession(accountId, expiresAt, sessionVersion));
  const supplied = Buffer.from(signature || "");
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) return null;
  return { accountId, expiresAt, sessionVersion };
}
async function issueSession(res, accountId) {
  const account = await accountStore.getAccount(accountId);
  if (!account) throw new Error("Owner account could not be loaded for a session");
  const sessionVersion = Number(account.sessionVersion || 0);
  const expiresAt = Date.now() + SESSION_TTL_MS;
  const signature = signSession(accountId, expiresAt, sessionVersion);
  res.setHeader("Set-Cookie", sessionCookie(`${accountId}.${expiresAt}.${sessionVersion}.${signature}`, Math.floor(SESSION_TTL_MS / 1000)));
}
async function currentAccount(req, res) {
  if (!requireAccountServices(res)) return null;
  const session = verifiedSession(req);
  if (!session) return null;
  const account = await accountStore.getAccount(session.accountId);
  if (Number(account?.sessionVersion || 0) !== session.sessionVersion) return null;
  return account || null;
}
async function requireAccount(req, res) {
  const account = await currentAccount(req, res);
  if (!account && !res.headersSent) res.status(401).json({ message: "Sign in to your owner account" });
  return account;
}
async function makePasswordHash(password) {
  const salt = crypto.randomBytes(16);
  const derived = await scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return `${salt.toString("hex")}:${Buffer.from(derived).toString("hex")}`;
}
async function verifyPassword(password, stored) {
  const [saltHex, digestHex] = safeString(stored).split(":");
  if (!/^[0-9a-f]{32}$/i.test(saltHex || "") || !/^[0-9a-f]{128}$/i.test(digestHex || "")) return false;
  const derived = Buffer.from(await scrypt(password, Buffer.from(saltHex, "hex"), 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }));
  const expected = Buffer.from(digestHex, "hex");
  return derived.length === expected.length && crypto.timingSafeEqual(derived, expected);
}
function claimError(res, error) {
  if (error?.code === "STORE_CLAIMED") {
    res.status(409).json({ message: "This POS key is already linked to another owner account. Ask that account owner to remove the store or delete their account." });
    return true;
  }
  return false;
}
async function verifySnapshotKey(apiKey, res) {
  if (apiKey.length < 24) { res.status(400).json({ message: "Enter a valid POS API key" }); return null; }
  if (!requireStorage(res)) return null;
  try {
    const record = await readSnapshot(apiKey);
    if (!record) { res.status(404).json({ message: "Sync this POS key to Owner Cloud before linking the café" }); return null; }
    return record;
  } catch (error) {
    logStorageError("account snapshot verification failed", error);
    res.status(500).json({ message: storageErrorMessage(error, "read") });
    return null;
  }
}

app.get("/api/health", (_req, res) => res.json({
  ok: true,
  service: "airavoto-owner-dashboard",
  storage: storageMode,
  storageReady: storageMode !== "unconfigured",
  accountStorage: accountStorageMode,
  accountStorageReady: Boolean(accountStore),
  accountsReady: Boolean(accountStore && sessionSecret.length >= 32),
  sessionSecretConfigured: sessionSecret.length >= 32,
  now: new Date().toISOString(),
}));

app.post("/api/auth/register", asyncRoute(async (req, res) => {
  if (!requireAccountServices(res)) return;
  const username = safeUsername(req.body?.username);
  const password = req.body?.password;
  const apiKey = safeString(req.body?.apiKey).trim();
  if (!validUsername(username) || !validPassword(password) || apiKey.length < 24) {
    return res.status(400).json({ message: "Provide a valid username (3-32 characters), a password of at least 12 characters, and the POS API key for a synced café" });
  }
  const record = await verifySnapshotKey(apiKey, res);
  if (!record) return;
  const passwordHash = await makePasswordHash(password);
  const accountId = crypto.randomUUID();
  try {
    await accountStore.createAccount({ id: accountId, username, passwordHash });
    await accountStore.claimStore(accountId, { id: crypto.randomUUID(), keyHash: hashKey(apiKey), cafeName: boundedText(record.snapshot?.cafe?.name, 120) || "Airavoto Gaming" });
    await issueSession(res, accountId);
    res.status(201).json({ ok: true, username });
  } catch (error) {
    await accountStore.deleteAccount(accountId).catch(() => {});
    if (error?.code === "USERNAME_TAKEN") return res.status(409).json({ message: "An owner account already exists for this username" });
    if (claimError(res, error)) return;
    console.error("owner account registration failed", { name: error?.name || "Error", code: error?.code || "" });
    res.status(500).json({ message: "Could not create owner account" });
  }
}));

app.post("/api/auth/login", asyncRoute(async (req, res) => {
  if (!requireAccountServices(res)) return;
  const username = safeUsername(req.body?.username);
  const password = req.body?.password;
  if (!validLoginUsername(username) || typeof password !== "string" || password.length > 128) return res.status(401).json({ message: "Username or password is incorrect" });
  const account = await accountStore.getAccountByUsername(username);
  if (!account || !await verifyPassword(password, account.passwordHash)) return res.status(401).json({ message: "Username or password is incorrect" });
  await issueSession(res, account.id);
  res.json({ ok: true, username: accountUsername(account) });
}));

app.post("/api/auth/recover", asyncRoute(async (req, res) => {
  if (!requireAccountServices(res)) return;
  const username = safeUsername(req.body?.username);
  const apiKey = safeString(req.body?.apiKey).trim();
  const password = req.body?.password;
  if (!validLoginUsername(username) || apiKey.length < 24 || !validPassword(password)) return res.status(400).json({ message: "Provide your username, a linked POS key, and a new password of at least 12 characters" });
  const account = await accountStore.getAccountByUsername(username);
  if (!account || !await accountStore.getClaimForAccount(account.id, hashKey(apiKey))) return res.status(400).json({ message: "Recovery could not be verified. Check the username and a POS key already linked to that account." });
  await accountStore.updatePasswordAndRevoke(account.id, await makePasswordHash(password));
  await issueSession(res, account.id);
  res.json({ ok: true, username: accountUsername(account) });
}));

app.post("/api/auth/logout", asyncRoute(async (req, res) => {
  if (!requireAccountServices(res)) return;
  const session = verifiedSession(req);
  if (session) {
    const account = await accountStore.getAccount(session.accountId);
    if (account && Number(account.sessionVersion || 0) === session.sessionVersion) await accountStore.revokeSessions(account.id);
  }
  clearSessionCookie(res);
  res.status(204).end();
}));

app.get("/api/auth/me", asyncRoute(async (req, res) => {
  const account = await requireAccount(req, res);
  if (!account) return;
  res.json({ username: accountUsername(account) });
}));

app.get("/api/account/stores", asyncRoute(async (req, res) => {
  const account = await requireAccount(req, res);
  if (!account) return;
  if (!requireStorage(res)) return;
  try {
    const claims = await accountStore.listStores(account.id);
    const stores = await Promise.all(claims.map(async (claim) => {
      const record = await readSnapshotByHash(claim.keyHash);
      return { id: claim.id, cafeName: claim.cafeName, snapshot: record?.snapshot || null, updatedAt: record?.updatedAt || null };
    }));
    res.setHeader("Cache-Control", "no-store");
    res.json({ stores });
  } catch (error) {
    logStorageError("owner stores read failed", error);
    res.status(500).json({ message: storageErrorMessage(error, "read") });
  }
}));

app.post("/api/account/stores", asyncRoute(async (req, res) => {
  const account = await requireAccount(req, res);
  if (!account) return;
  const apiKey = safeString(req.body?.apiKey).trim();
  const record = await verifySnapshotKey(apiKey, res);
  if (!record) return;
  const keyHash = hashKey(apiKey);
  const existing = await accountStore.getClaimForAccount(account.id, keyHash);
  if (existing) return res.json({ ok: true, id: existing.id, cafeName: existing.cafeName });
  try {
    const claim = await accountStore.claimStore(account.id, { id: crypto.randomUUID(), keyHash, cafeName: boundedText(req.body?.cafeName, 120) || boundedText(record.snapshot?.cafe?.name, 120) || "Airavoto Gaming" });
    res.status(201).json({ ok: true, id: claim.id, cafeName: claim.cafeName });
  } catch (error) {
    if (claimError(res, error)) return;
    console.error("owner store claim failed", { name: error?.name || "Error", code: error?.code || "" });
    res.status(500).json({ message: "Could not link this POS store" });
  }
}));

app.delete("/api/account/stores/:id", asyncRoute(async (req, res) => {
  const account = await requireAccount(req, res);
  if (!account) return;
  const removed = await accountStore.removeStore(account.id, boundedText(req.params.id, 80));
  res.status(removed ? 204 : 404).end();
}));

app.delete("/api/account", asyncRoute(async (req, res) => {
  const account = await requireAccount(req, res);
  if (!account) return;
  await accountStore.deleteAccount(account.id);
  clearSessionCookie(res);
  res.status(204).end();
}));

app.get("/api/owner-key/status", async (req, res) => {
  const apiKey = getApiKey(req);
  if (apiKey.length < 24) return res.status(401).json({ message: "A valid Airavoto cloud API key is required" });
  if (!requireAccountServices(res)) return;
  try {
    const claim = await accountStore.getClaimByHash(hashKey(apiKey));
    res.setHeader("Cache-Control", "no-store");
    res.json({ locked: Boolean(claim) });
  } catch (error) {
    console.error("owner key lock status failed", { name: error?.name || "Error", code: error?.code || "" });
    res.status(503).json({ message: "Could not verify owner account lock; key regeneration must remain blocked" });
  }
});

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

app.use((error, req, res, _next) => {
  if (res.headersSent) return;
  const code = safeString(error?.Code || error?.code);
  console.error("dashboard request failed", { path: safeString(req.path), name: safeString(error?.name, "Error"), code });
  if (error?.status === 400 || error?.status === 413) return res.status(error.status).json({ message: "Request body is invalid or too large" });
  const accountRequest = /^\/api\/(auth|account|owner-key)(\/|$)/.test(req.path);
  res.status(accountRequest ? 503 : 500).json({ message: accountRequest ? "Owner account service is temporarily unavailable" : "Request could not be completed" });
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

await ensureStore();
app.listen(port, "0.0.0.0", () => console.log(`Airavoto Owner Dashboard listening on ${port}; storage=${storageMode}; accounts=${Boolean(accountStore && sessionSecret.length >= 32)}`));
