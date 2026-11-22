import express from "express";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const port = Number(process.env.PORT || 10000);
const dataFile = path.join(__dirname, "data", "snapshot.json");
const pool = process.env.DATABASE_URL ? (await import("pg")).default.Pool : null;
const db = pool ? new pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } }) : null;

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

async function ensureStore() {
  if (db) {
    await db.query(`CREATE TABLE IF NOT EXISTS owner_cloud_snapshots (
      api_key_hash TEXT PRIMARY KEY,
      snapshot JSONB NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
  } else {
    await fs.mkdir(path.dirname(dataFile), { recursive: true });
  }
}

async function saveSnapshot(apiKey, snapshot) {
  const keyHash = hashKey(apiKey);
  if (db) {
    await db.query(`INSERT INTO owner_cloud_snapshots (api_key_hash, snapshot, updated_at)
      VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (api_key_hash) DO UPDATE SET snapshot = EXCLUDED.snapshot, updated_at = NOW()`, [keyHash, JSON.stringify(snapshot)]);
    return;
  }
  let store = {};
  try { store = JSON.parse(await fs.readFile(dataFile, "utf8")); } catch {}
  store[keyHash] = { snapshot, updatedAt: new Date().toISOString() };
  await fs.writeFile(dataFile, JSON.stringify(store, null, 2));
}

async function readSnapshot(apiKey) {
  const keyHash = hashKey(apiKey);
  if (db) {
    const result = await db.query("SELECT snapshot, updated_at FROM owner_cloud_snapshots WHERE api_key_hash = $1 LIMIT 1", [keyHash]);
    if (!result.rows[0]) return null;
    return { snapshot: result.rows[0].snapshot, updatedAt: result.rows[0].updated_at };
  }
  try {
    const store = JSON.parse(await fs.readFile(dataFile, "utf8"));
    return store[keyHash] || null;
  } catch { return null; }
}

function getApiKey(req) {
  return safeString(req.get("x-airavoto-api-key")) || safeString(req.body?.apiKey) || safeString(req.query?.apiKey);
}

app.get("/api/health", (_req, res) => res.json({ ok: true, service: "airavoto-owner-dashboard", now: new Date().toISOString() }));

app.post("/api/sync", async (req, res) => {
  const apiKey = getApiKey(req);
  if (apiKey.length < 24) return res.status(401).json({ message: "A valid Airavoto cloud API key is required" });
  const payload = req.body?.snapshot;
  if (!payload || typeof payload !== "object") return res.status(400).json({ message: "snapshot is required" });
  const snapshot = {
    cafe: payload.cafe || { name: "Airavoto Gaming" },
    totals: payload.totals || {},
    active: payload.active || {},
    inventory: payload.inventory || {},
    syncedAt: new Date().toISOString(),
    source: "Airavoto Gaming POS"
  };
  try {
    await saveSnapshot(apiKey, snapshot);
    res.json({ ok: true, syncedAt: snapshot.syncedAt });
  } catch (error) {
    console.error("sync failed", error);
    res.status(500).json({ message: "Cloud snapshot could not be stored" });
  }
});

app.get("/api/dashboard", async (req, res) => {
  const apiKey = getApiKey(req);
  if (apiKey.length < 24) return res.status(401).json({ message: "Enter the API key from POS Settings" });
  try {
    const record = await readSnapshot(apiKey);
    if (!record) return res.status(404).json({ message: "No POS sync found for this API key" });
    res.json(record);
  } catch (error) {
    console.error("dashboard read failed", error);
    res.status(500).json({ message: "Cloud snapshot could not be read" });
  }
});

app.get("*", (_req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));

await ensureStore();
app.listen(port, "0.0.0.0", () => console.log(`Airavoto Owner Dashboard listening on ${port}`));
