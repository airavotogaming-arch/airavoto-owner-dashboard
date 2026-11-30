import crypto from "node:crypto";
import { GetObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";

const REGISTRY_VERSION = 1;
const REGISTRY_KEY = "owner-accounts/registry-v1.json";
const emptyState = () => ({ version: REGISTRY_VERSION, accounts: [], claims: [] });
const clone = (value) => value == null ? value : JSON.parse(JSON.stringify(value));
const accountIdentifier = (account) => String(account?.username || account?.email || "").trim().toLowerCase();

function deriveEncryptionKey(secret) {
  if (typeof secret !== "string" || Buffer.byteLength(secret) < 32) {
    throw new Error("Owner account encryption requires a session secret of at least 32 bytes");
  }
  return Buffer.from(crypto.hkdfSync(
    "sha256",
    Buffer.from(secret, "utf8"),
    Buffer.from("airavoto-owner-account-registry-v1", "utf8"),
    Buffer.from("private-b2-registry-encryption", "utf8"),
    32,
  ));
}

function encryptState(state, key) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(JSON.stringify(state), "utf8"), cipher.final()]);
  return JSON.stringify({
    format: "airavoto-owner-account-registry",
    version: REGISTRY_VERSION,
    iv: iv.toString("base64url"),
    tag: cipher.getAuthTag().toString("base64url"),
    ciphertext: ciphertext.toString("base64url"),
  });
}

function decryptState(text, key) {
  let envelope;
  try { envelope = JSON.parse(text); }
  catch { throw new Error("Backblaze owner account registry is not valid JSON"); }
  if (envelope?.format !== "airavoto-owner-account-registry" || envelope.version !== REGISTRY_VERSION) {
    throw new Error("Backblaze owner account registry format is unsupported");
  }
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(envelope.iv, "base64url"));
    decipher.setAuthTag(Buffer.from(envelope.tag, "base64url"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(envelope.ciphertext, "base64url")),
      decipher.final(),
    ]).toString("utf8");
    const state = JSON.parse(plaintext);
    if (state?.version !== REGISTRY_VERSION || !Array.isArray(state.accounts) || !Array.isArray(state.claims)) {
      throw new Error("Backblaze owner account registry contents are invalid");
    }
    return state;
  } catch (error) {
    if (error?.message?.includes("registry contents")) throw error;
    throw new Error("Could not decrypt the Backblaze owner account registry; verify the stable OWNER_SESSION_SECRET");
  }
}

function isMissingObject(error) {
  return [error?.name, error?.Code, error?.code].some((code) => typeof code === "string" && ["NoSuchKey", "NoSuchObject", "NotFound"].includes(code));
}

export function createMemoryAccountStore() {
  const accounts = new Map();
  const usernames = new Map();
  const claims = new Map();
  return {
    async initialize() {},
    async createAccount(account) {
      const username = accountIdentifier(account);
      if (usernames.has(username)) throw Object.assign(new Error("username already registered"), { code: "USERNAME_TAKEN" });
      accounts.set(account.id, { ...account });
      usernames.set(username, account.id);
      return { ...account };
    },
    async getAccountByUsername(username) {
      const identifier = accountIdentifier({ username });
      const id = usernames.get(identifier);
      if (id) return { ...accounts.get(id) };
      const value = [...accounts.values()].find((item) => accountIdentifier(item) === identifier);
      return value ? { ...value } : null;
    },
    async getAccount(id) { return accounts.has(id) ? { ...accounts.get(id) } : null; },
    async claimStore(accountId, store) {
      if (claims.has(store.keyHash)) throw Object.assign(new Error("store already claimed"), { code: "STORE_CLAIMED" });
      const value = { id: store.id, accountId, keyHash: store.keyHash, cafeName: store.cafeName, createdAt: new Date().toISOString() };
      claims.set(store.keyHash, value);
      return { ...value };
    },
    async listStores(accountId) { return [...claims.values()].filter((item) => item.accountId === accountId).map((item) => ({ ...item })); },
    async getClaimByHash(keyHash) { const item = claims.get(keyHash); return item ? { ...item } : null; },
    async getClaimForAccount(accountId, keyHash) { const item = claims.get(keyHash); return item?.accountId === accountId ? { ...item } : null; },
    async updatePasswordAndRevoke(accountId, passwordHash) {
      const account = accounts.get(accountId);
      if (!account) return false;
      accounts.set(accountId, { ...account, passwordHash, sessionVersion: Number(account.sessionVersion || 0) + 1 });
      return true;
    },
    async revokeSessions(accountId) {
      const account = accounts.get(accountId);
      if (!account) return false;
      accounts.set(accountId, { ...account, sessionVersion: Number(account.sessionVersion || 0) + 1 });
      return true;
    },
    async deleteAccount(accountId) {
      if (!accounts.has(accountId)) return false;
      const username = accountIdentifier(accounts.get(accountId));
      accounts.delete(accountId);
      usernames.delete(username);
      for (const [hash, item] of claims) if (item.accountId === accountId) claims.delete(hash);
      return true;
    },
    async removeStore(accountId, storeId) {
      for (const [hash, item] of claims) if (item.accountId === accountId && item.id === storeId) { claims.delete(hash); return true; }
      return false;
    },
    async close() {},
  };
}

export function createB2AccountStore({ client, bucket, secret, objectKey = REGISTRY_KEY }) {
  if (!client || !bucket) throw new Error("Backblaze B2 account storage requires a client and bucket");
  const encryptionKey = deriveEncryptionKey(secret);
  let state = emptyState();
  let initialized = false;
  let writeQueue = Promise.resolve();

  async function persist(nextState) {
    const body = encryptState(nextState, encryptionKey);
    await client.send(new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      Body: body,
      ContentType: "application/json",
      CacheControl: "no-store",
    }));
  }

  async function load() {
    try {
      const result = await client.send(new GetObjectCommand({ Bucket: bucket, Key: objectKey }));
      return decryptState(await result.Body.transformToString(), encryptionKey);
    } catch (error) {
      if (isMissingObject(error)) return null;
      throw error;
    }
  }

  async function mutate(operation) {
    if (!initialized) throw new Error("Backblaze owner account store is not initialized");
    const pending = writeQueue.then(async () => {
      const nextState = clone(state);
      const result = operation(nextState);
      await persist(nextState);
      state = nextState;
      return clone(result);
    });
    writeQueue = pending.then(() => undefined, () => undefined);
    return pending;
  }

  return {
    async initialize() {
      if (initialized) return;
      const existing = await load();
      state = existing || emptyState();
      if (!existing) await persist(state);
      initialized = true;
    },
    async createAccount(account) {
      return mutate((next) => {
        const username = accountIdentifier(account);
        if (next.accounts.some((item) => accountIdentifier(item) === username)) throw Object.assign(new Error("username already registered"), { code: "USERNAME_TAKEN" });
        if (next.accounts.some((item) => item.id === account.id)) throw Object.assign(new Error("account already exists"), { code: "ACCOUNT_EXISTS" });
        const value = { ...account, sessionVersion: Number(account.sessionVersion || 0), createdAt: account.createdAt || new Date().toISOString() };
        next.accounts.push(value);
        return value;
      });
    },
    async getAccountByUsername(username) {
      const identifier = accountIdentifier({ username });
      const value = state.accounts.find((item) => accountIdentifier(item) === identifier);
      return value ? clone(value) : null;
    },
    async getAccount(id) {
      const value = state.accounts.find((item) => item.id === id);
      return value ? clone(value) : null;
    },
    async claimStore(accountId, store) {
      return mutate((next) => {
        if (!next.accounts.some((item) => item.id === accountId)) throw Object.assign(new Error("owner account not found"), { code: "ACCOUNT_NOT_FOUND" });
        if (next.claims.some((item) => item.keyHash === store.keyHash)) throw Object.assign(new Error("store already claimed"), { code: "STORE_CLAIMED" });
        const value = { id: store.id, accountId, keyHash: store.keyHash, cafeName: store.cafeName, createdAt: new Date().toISOString() };
        next.claims.push(value);
        return value;
      });
    },
    async listStores(accountId) {
      return state.claims.filter((item) => item.accountId === accountId).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)).map(clone);
    },
    async getClaimByHash(keyHash) {
      const value = state.claims.find((item) => item.keyHash === keyHash);
      return value ? clone(value) : null;
    },
    async getClaimForAccount(accountId, keyHash) {
      const value = state.claims.find((item) => item.accountId === accountId && item.keyHash === keyHash);
      return value ? clone(value) : null;
    },
    async updatePasswordAndRevoke(accountId, passwordHash) {
      return mutate((next) => {
        const account = next.accounts.find((item) => item.id === accountId);
        if (!account) return false;
        account.passwordHash = passwordHash;
        account.sessionVersion = Number(account.sessionVersion || 0) + 1;
        return true;
      });
    },
    async revokeSessions(accountId) {
      return mutate((next) => {
        const account = next.accounts.find((item) => item.id === accountId);
        if (!account) return false;
        account.sessionVersion = Number(account.sessionVersion || 0) + 1;
        return true;
      });
    },
    async deleteAccount(accountId) {
      return mutate((next) => {
        const present = next.accounts.some((item) => item.id === accountId);
        if (!present) return false;
        next.accounts = next.accounts.filter((item) => item.id !== accountId);
        next.claims = next.claims.filter((item) => item.accountId !== accountId);
        return true;
      });
    },
    async removeStore(accountId, storeId) {
      return mutate((next) => {
        const index = next.claims.findIndex((item) => item.accountId === accountId && item.id === storeId);
        if (index < 0) return false;
        next.claims.splice(index, 1);
        return true;
      });
    },
    async close() { await writeQueue; },
  };
}
