import assert from "node:assert/strict";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { S3Client } from "@aws-sdk/client-s3";
import { createB2AccountStore } from "../lib/account-store.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const serverPath = fileURLToPath(new URL("../server.mjs", import.meta.url));
const bucket = "owner-account-test-bucket";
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
function s3Mock() {
  objects.clear();
  return createServer(async (req, res) => {
    const parts = new URL(req.url, "http://127.0.0.1").pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const requestedBucket = parts[0];
    const key = parts.slice(1).join("/");
    if (requestedBucket !== bucket || !key) {
      res.writeHead(404, { "Content-Type": "application/xml" });
      res.end(`<Error><Code>${requestedBucket !== bucket ? "NoSuchBucket" : "NoSuchKey"}</Code></Error>`);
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
    res.end("<Error><Code>NoSuchKey</Code></Error>");
  });
}
const snapshotServer = s3Mock();
const snapshotPort = await listen(snapshotServer);
const testEnv = {
  NODE_ENV: "production",
  PORT: "",
  RENDER_SERVICE_ID: "test-service",
  OWNER_SESSION_SECRET: "test-only-session-secret-with-32-bytes-minimum",
  B2_ENDPOINT: `http://127.0.0.1:${snapshotPort}`,
  B2_REGION: "us-west-004",
  B2_BUCKET: bucket,
  B2_KEY_ID: "synthetic-account-key-id",
  B2_APPLICATION_KEY: "synthetic-account-application-key",
  B2_FORCE_PATH_STYLE: "true",
};

async function startDashboard(t) {
  objects.clear();
  const port = await unusedPort();
  const child = spawn(process.execPath, [serverPath], {
    cwd: root,
    env: { ...process.env, ...testEnv, PORT: String(port) },
    stdio: ["ignore", "ignore", "ignore"],
  });
  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await Promise.race([once(child, "exit"), delay(2000)]);
    }
  });
  const baseUrl = `http://127.0.0.1:${port}`;
  for (let attempt = 0; attempt < 80; attempt += 1) {
    if (child.exitCode !== null) throw new Error(`Dashboard process exited during startup (${child.exitCode})`);
    try { if ((await fetch(`${baseUrl}/api/health`)).ok) return baseUrl; } catch {}
    await delay(100);
  }
  child.kill();
  throw new Error("Dashboard did not become ready in time");
}
function makeKey() { return `airavoto_${randomBytes(24).toString("hex")}`; }
async function syncStore(baseUrl, apiKey, cafeName) {
  const response = await fetch(`${baseUrl}/api/sync`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Airavoto-API-Key": apiKey },
    body: JSON.stringify({ snapshot: { cafe: { name: cafeName }, totals: { todayRevenue: 75 } } }),
  });
  assert.equal(response.status, 200);
}
function ownerCookie(response) {
  const cookie = response.headers.get("set-cookie");
  assert.ok(cookie?.startsWith("airavoto_owner_session="), "response should set an owner session cookie");
  return cookie.split(";")[0];
}
async function register(baseUrl, { username = "ownername", password = "Secure owner password 1", apiKey } = {}) {
  const response = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password, apiKey }),
  });
  return { response, cookie: response.ok ? ownerCookie(response) : "" };
}
async function accountFetch(baseUrl, cookie, route, options = {}) {
  return fetch(`${baseUrl}${route}`, { ...options, headers: { ...(options.body ? { "Content-Type": "application/json" } : {}), ...(cookie ? { Cookie: cookie } : {}), ...options.headers } });
}

test("the B2 account registry is encrypted and survives a store restart", async () => {
  objects.clear();
  const client = new S3Client({
    endpoint: testEnv.B2_ENDPOINT,
    region: testEnv.B2_REGION,
    credentials: { accessKeyId: testEnv.B2_KEY_ID, secretAccessKey: testEnv.B2_APPLICATION_KEY },
    forcePathStyle: true,
  });
  const options = { client, bucket, secret: testEnv.OWNER_SESSION_SECRET };
  const first = createB2AccountStore(options);
  await first.initialize();
  await first.createAccount({ id: "owner-1", username: "registryowner", passwordHash: "salt:hash" });
  await first.createAccount({ id: "legacy-owner", email: "legacy@example.com", passwordHash: "legacy-salt:legacy-hash" });
  await first.claimStore("owner-1", { id: "cafe-1", keyHash: "a".repeat(64), cafeName: "Encrypted Cafe" });
  assert.equal(await first.updatePasswordAndRevoke("owner-1", "new-salt:new-hash"), true);
  const encryptedObject = objects.get("owner-accounts/registry-v1.json");
  assert.match(encryptedObject, /"ciphertext"/);
  assert.equal(encryptedObject.includes("registryowner"), false);
  assert.equal(encryptedObject.includes("legacy@example.com"), false);
  assert.equal(encryptedObject.includes("salt:hash"), false);
  await first.close();

  const restored = createB2AccountStore(options);
  await restored.initialize();
  assert.equal((await restored.getAccountByUsername("registryowner")).passwordHash, "new-salt:new-hash");
  assert.equal((await restored.getAccountByUsername("legacy@example.com")).passwordHash, "legacy-salt:legacy-hash");
  assert.equal((await restored.getAccount("owner-1")).sessionVersion, 1);
  assert.equal((await restored.listStores("owner-1"))[0].cafeName, "Encrypted Cafe");
  await restored.close();

  const wrongSecret = createB2AccountStore({ ...options, secret: "another stable test secret with over 32 bytes" });
  await assert.rejects(wrongSecret.initialize(), /Could not decrypt/);
  client.destroy();
});

test("username registration and login create an authenticated session for a synced café", async (t) => {
  const baseUrl = await startDashboard(t);
  const health = await fetch(`${baseUrl}/api/health`).then((response) => response.json());
  assert.equal(health.accountStorage, "backblaze-b2");
  assert.equal(health.accountStorageReady, true);
  assert.equal(health.accountsReady, true);
  const apiKey = makeKey();
  await syncStore(baseUrl, apiKey, "North Cafe");

  const invalidEmailAsNewUsername = await register(baseUrl, { username: "owner@example.com", apiKey });
  assert.equal(invalidEmailAsNewUsername.response.status, 400);
  const { response: registration, cookie } = await register(baseUrl, { username: "ownername", apiKey });
  assert.equal(registration.status, 201);
  assert.equal((await registration.json()).username, "ownername");
  assert.equal((await accountFetch(baseUrl, cookie, "/api/auth/me")).status, 200);

  const wrongPassword = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "ownername", password: "not the right password" }),
  });
  assert.equal(wrongPassword.status, 401);
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: " OWNERNAME ", password: "Secure owner password 1" }),
  });
  assert.equal(login.status, 200);
  const loginCookie = ownerCookie(login);
  assert.equal((await accountFetch(baseUrl, loginCookie, "/api/auth/me")).status, 200);
  assert.equal((await accountFetch(baseUrl, loginCookie, "/api/auth/logout", { method: "POST" })).status, 204);
  assert.equal((await accountFetch(baseUrl, loginCookie, "/api/auth/me")).status, 401);
  const duplicateUsername = await register(baseUrl, { username: "OWNERNAME", apiKey });
  assert.equal(duplicateUsername.response.status, 409);
});

test("recovery proves possession of a claimed POS key and invalidates the old session", async (t) => {
  const baseUrl = await startDashboard(t);
  const apiKey = makeKey();
  await syncStore(baseUrl, apiKey, "Recovery Cafe");
  const { cookie } = await register(baseUrl, { apiKey });

  const rejected = await fetch(`${baseUrl}/api/auth/recover`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "ownername", apiKey: makeKey(), password: "New secure owner password" }),
  });
  assert.equal(rejected.status, 400);

  const recovery = await fetch(`${baseUrl}/api/auth/recover`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "ownername", apiKey, password: "New secure owner password" }),
  });
  assert.equal(recovery.status, 200);
  assert.equal((await accountFetch(baseUrl, cookie, "/api/auth/me")).status, 401);
  assert.equal((await accountFetch(baseUrl, ownerCookie(recovery), "/api/auth/me")).status, 200);
  const newLogin = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "ownername", password: "New secure owner password" }),
  });
  assert.equal(newLogin.status, 200);
});

test("a café claim is visible only to its owner and cannot be claimed by another account", async (t) => {
  const baseUrl = await startDashboard(t);
  const keyOne = makeKey();
  const keyTwo = makeKey();
  await syncStore(baseUrl, keyOne, "North Cafe");
  await syncStore(baseUrl, keyTwo, "South Cafe");
  const first = await register(baseUrl, { username: "northowner", apiKey: keyOne });
  assert.equal(first.response.status, 201);
  const second = await register(baseUrl, { username: "southowner", apiKey: keyTwo });
  assert.equal(second.response.status, 201);

  const firstStores = await accountFetch(baseUrl, first.cookie, "/api/account/stores").then((response) => response.json());
  assert.deepEqual(firstStores.stores.map((store) => store.cafeName), ["North Cafe"]);
  assert.deepEqual(firstStores.stores[0].snapshot.cafe, { name: "North Cafe" });
  assert.equal(Object.hasOwn(firstStores.stores[0], "keyHash"), false);

  const stolenClaim = await accountFetch(baseUrl, first.cookie, "/api/account/stores", {
    method: "POST", body: JSON.stringify({ apiKey: keyTwo }),
  });
  assert.equal(stolenClaim.status, 409);
  const unauthorized = await fetch(`${baseUrl}/api/account/stores`);
  assert.equal(unauthorized.status, 401);
  const secondStores = await accountFetch(baseUrl, second.cookie, "/api/account/stores").then((response) => response.json());
  assert.deepEqual(secondStores.stores.map((store) => store.cafeName), ["South Cafe"]);
});

test("account deletion releases the POS regeneration lock and revokes its session", async (t) => {
  const baseUrl = await startDashboard(t);
  const apiKey = makeKey();
  await syncStore(baseUrl, apiKey, "Release Cafe");
  const owner = await register(baseUrl, { apiKey });
  assert.equal(owner.response.status, 201);
  const statusUrl = `${baseUrl}/api/owner-key/status`;
  const headers = { "X-Airavoto-API-Key": apiKey };
  assert.deepEqual(await fetch(statusUrl, { headers }).then((response) => response.json()), { locked: true });

  const deletion = await accountFetch(baseUrl, owner.cookie, "/api/account", { method: "DELETE" });
  assert.equal(deletion.status, 204);
  assert.equal((await accountFetch(baseUrl, owner.cookie, "/api/auth/me")).status, 401);
  assert.deepEqual(await fetch(statusUrl, { headers }).then((response) => response.json()), { locked: false });

  const newOwner = await register(baseUrl, { username: "newowner", apiKey });
  assert.equal(newOwner.response.status, 201, "a released café can be claimed again");
});

test.after(async () => {
  await new Promise((resolve, reject) => snapshotServer.close((error) => error ? reject(error) : resolve()));
});
