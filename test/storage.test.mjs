import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const serverPath = fileURLToPath(new URL("../server.mjs", import.meta.url));
const bucket = "owner-cloud-test-bucket";
const objects = new Map();

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function unusedPort() {
  const server = createServer();
  const port = await listen(server);
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  return port;
}

function makeS3Mock() {
  objects.clear();
  return createServer(async (req, res) => {
    const parts = new URL(req.url, "http://127.0.0.1").pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const requestedBucket = parts[0];
    const key = parts.slice(1).join("/");
    if (requestedBucket !== bucket) {
      res.writeHead(404, { "Content-Type": "application/xml" });
      res.end("<Error><Code>NoSuchBucket</Code></Error>");
      return;
    }
    if (!key) {
      res.writeHead(404, { "Content-Type": "application/xml" });
      res.end("<Error><Code>NoSuchKey</Code></Error>");
      return;
    }
    if (req.method === "PUT") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      objects.set(key, Buffer.concat(chunks).toString("utf8"));
      res.writeHead(200, { "Content-Length": "0" });
      res.end();
      return;
    }
    if (req.method === "GET" && objects.has(key)) {
      const body = objects.get(key);
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) });
      res.end(body);
      return;
    }
    res.writeHead(404, { "Content-Type": "application/xml" });
    res.end("<Error><Code>NoSuchKey</Code><Message>Not found</Message></Error>");
  });
}

async function startDashboard(extraEnv = {}) {
  const port = await unusedPort();
  const child = spawn(process.execPath, [serverPath], {
    cwd: root,
    env: { ...process.env, NODE_ENV: "production", PORT: String(port), RENDER_SERVICE_ID: "test-service", ...extraEnv },
    stdio: ["ignore", "ignore", "ignore"],
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  let ready = false;
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Dashboard process exited during startup (${child.exitCode})`);
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) { ready = true; break; }
    } catch {}
    await delay(100);
  }
  if (!ready) {
    child.kill();
    throw new Error("Dashboard did not become ready in time");
  }
  return { child, baseUrl };
}

async function stopDashboard(child) {
  if (child.exitCode !== null) return;
  child.kill();
  await Promise.race([once(child, "exit"), delay(2000)]);
}

const b2Mock = makeS3Mock();
const b2Port = await listen(b2Mock);
const b2Env = {
  B2_ENDPOINT: `http://127.0.0.1:${b2Port}`,
  B2_REGION: "us-west-004",
  B2_BUCKET: bucket,
  B2_KEY_ID: "synthetic-test-key-id",
  B2_APPLICATION_KEY: "synthetic-test-application-key",
  B2_FORCE_PATH_STYLE: "true",
};

test("B2 stores by SHA-256 key digest and returns the complete POS snapshot", async (t) => {
  const { child, baseUrl } = await startDashboard(b2Env);
  t.after(async () => stopDashboard(child));

  const apiKey = `airavoto_${randomBytes(24).toString("hex")}`;
  const snapshotInput = {
    cafe: { name: "Synthetic Cafe" },
    totals: { todayRevenue: 1234, todaySessions: 7, foodRevenue: 234 },
    active: { activeSessions: 2, onlineStations: 6, totalStations: 8 },
    inventory: { trackedItems: 12, lowStock: 1 },
    membershipMetrics: { totalMembers: 9, availableHours: 18.5, sales: 3500, creditsRedeemedToday: 1.5 },
    retention: { totalCustomers: 20, repeatCustomers: 8, retentionRate: 40, averageVisits: 2.2 },
    categoryMetrics: { PC: { sessions: 5, revenue: 900, activeSessions: 2, totalStations: 6 } },
    staff: {
      attendance: [{ name: "Test Operator", role: "Staff", clockInAt: "2026-11-29T09:00:00+05:30", clockOutAt: null, status: "On shift" }],
      activity: [{ staffName: "Test Operator", action: "Updated inventory", details: "Item stock changed", createdAt: "2026-11-29T09:12:00+05:30" }],
      permissions: { onShift: ["View sessions"], offShift: ["View personal schedule"] },
    },
  };
  const health = await fetch(`${baseUrl}/api/health`).then((response) => response.json());
  assert.equal(health.storage, "backblaze-b2");
  assert.equal(health.storageReady, true);

  const syncResponse = await fetch(`${baseUrl}/api/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Airavoto-API-Key": apiKey },
    body: JSON.stringify({ snapshot: snapshotInput }),
  });
  assert.equal(syncResponse.status, 200);
  const syncResult = await syncResponse.json();
  assert.equal(syncResult.ok, true);

  const digest = createHash("sha256").update(apiKey).digest("hex");
  const expectedObjectKey = `snapshots/${digest}.json`;
  assert.deepEqual([...objects.keys()], [expectedObjectKey]);
  assert.equal(objects.get(expectedObjectKey).includes(apiKey), false);

  const dashboardResponse = await fetch(`${baseUrl}/api/dashboard`, { headers: { "X-Airavoto-API-Key": apiKey } });
  assert.equal(dashboardResponse.status, 200);
  const record = await dashboardResponse.json();
  assert.deepEqual(record.snapshot.cafe, snapshotInput.cafe);
  assert.deepEqual(record.snapshot.totals, snapshotInput.totals);
  assert.deepEqual(record.snapshot.active, snapshotInput.active);
  assert.deepEqual(record.snapshot.inventory, snapshotInput.inventory);
  assert.deepEqual(record.snapshot.membershipMetrics, snapshotInput.membershipMetrics);
  assert.deepEqual(record.snapshot.retention, snapshotInput.retention);
  assert.deepEqual(record.snapshot.categoryMetrics, snapshotInput.categoryMetrics);
  assert.deepEqual(record.snapshot.staff, snapshotInput.staff);
  assert.equal(record.snapshot.source, "Airavoto Gaming POS");

  const missingKeyResponse = await fetch(`${baseUrl}/api/dashboard`, {
    headers: { "X-Airavoto-API-Key": `airavoto_${randomBytes(24).toString("hex")}` },
  });
  assert.equal(missingKeyResponse.status, 404);
  const shortKeyResponse = await fetch(`${baseUrl}/api/dashboard`, { headers: { "X-Airavoto-API-Key": "too-short" } });
  assert.equal(shortKeyResponse.status, 401);
});

test("a missing B2 bucket is not reported as a missing POS sync", async (t) => {
  const { child, baseUrl } = await startDashboard({ ...b2Env, B2_BUCKET: "owner-cloud-missing-test-bucket" });
  t.after(async () => stopDashboard(child));

  const apiKey = `airavoto_${randomBytes(24).toString("hex")}`;
  const response = await fetch(`${baseUrl}/api/dashboard`, {
    headers: { "X-Airavoto-API-Key": apiKey },
  });
  assert.equal(response.status, 500);
  const errorMessage = "Backblaze could not find the configured bucket. Check B2_BUCKET, the bucket region, and the application key's bucket scope.";
  assert.deepEqual(await response.json(), { message: errorMessage });

  const syncResponse = await fetch(`${baseUrl}/api/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Airavoto-API-Key": apiKey },
    body: JSON.stringify({ snapshot: { cafe: { name: "Synthetic Cafe" } } }),
  });
  assert.equal(syncResponse.status, 500);
  assert.deepEqual(await syncResponse.json(), { message: errorMessage });
});

test("production does not fall back to ephemeral local JSON when B2 is missing", async (t) => {
  const { child, baseUrl } = await startDashboard({
    B2_ENDPOINT: "", B2_REGION: "", B2_BUCKET: "", B2_KEY_ID: "", B2_APPLICATION_KEY: "", B2_FORCE_PATH_STYLE: "",
  });
  t.after(async () => stopDashboard(child));

  const health = await fetch(`${baseUrl}/api/health`).then((response) => response.json());
  assert.equal(health.ok, true);
  assert.equal(health.storage, "unconfigured");
  assert.equal(health.storageReady, false);
  const response = await fetch(`${baseUrl}/api/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Airavoto-API-Key": `airavoto_${randomBytes(24).toString("hex")}` },
    body: JSON.stringify({ snapshot: { cafe: { name: "No persistence" } } }),
  });
  assert.equal(response.status, 503);
  assert.match((await response.json()).message, /Backblaze B2 settings/);
});

test.after(async () => {
  await new Promise((resolve, reject) => b2Mock.close((error) => error ? reject(error) : resolve()));
});
