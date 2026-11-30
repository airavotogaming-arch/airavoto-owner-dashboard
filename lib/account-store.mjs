import { Pool } from "pg";

export function createMemoryAccountStore() {
  const accounts = new Map();
  const emails = new Map();
  const claims = new Map();
  const sessions = new Map();
  return {
    async initialize() {},
    async createAccount(account) {
      if (emails.has(account.email)) throw Object.assign(new Error("email already registered"), { code: "EMAIL_TAKEN" });
      accounts.set(account.id, { ...account });
      emails.set(account.email, account.id);
      return { ...account };
    },
    async getAccountByEmail(email) { const id = emails.get(email); return id ? { ...accounts.get(id) } : null; },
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
    async createSession(session) { sessions.set(session.id, { ...session }); },
    async getSession(id) { const item = sessions.get(id); return item ? { ...item } : null; },
    async deleteSession(id) { sessions.delete(id); },
    async updatePasswordAndRevoke(accountId, passwordHash) {
      const account = accounts.get(accountId);
      if (!account) return false;
      accounts.set(accountId, { ...account, passwordHash });
      for (const [id, item] of sessions) if (item.accountId === accountId) sessions.delete(id);
      return true;
    },
    async deleteAccount(accountId) {
      if (!accounts.has(accountId)) return false;
      const email = accounts.get(accountId).email;
      accounts.delete(accountId);
      emails.delete(email);
      for (const [hash, item] of claims) if (item.accountId === accountId) claims.delete(hash);
      for (const [id, item] of sessions) if (item.accountId === accountId) sessions.delete(id);
      return true;
    },
    async removeStore(accountId, storeId) {
      for (const [hash, item] of claims) if (item.accountId === accountId && item.id === storeId) { claims.delete(hash); return true; }
      return false;
    },
    async close() {},
  };
}

export function createPostgresAccountStore(databaseUrl) {
  const pool = new Pool({ connectionString: databaseUrl, max: 5, idleTimeoutMillis: 30_000 });
  return {
    async initialize() {
      await pool.query(`
        CREATE TABLE IF NOT EXISTS owner_accounts (
          id TEXT PRIMARY KEY,
          email TEXT NOT NULL UNIQUE,
          password_hash TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS owner_store_claims (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL REFERENCES owner_accounts(id) ON DELETE CASCADE,
          key_hash TEXT NOT NULL UNIQUE,
          cafe_name TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS owner_store_claims_account_idx ON owner_store_claims(account_id);
        CREATE TABLE IF NOT EXISTS owner_sessions (
          id TEXT PRIMARY KEY,
          account_id TEXT NOT NULL REFERENCES owner_accounts(id) ON DELETE CASCADE,
          expires_at BIGINT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS owner_sessions_account_idx ON owner_sessions(account_id);
      `);
    },
    async createAccount(account) {
      try {
        const result = await pool.query("INSERT INTO owner_accounts(id,email,password_hash) VALUES($1,$2,$3) RETURNING id,email,password_hash", [account.id, account.email, account.passwordHash]);
        return result.rows[0];
      } catch (error) {
        if (error?.code === "23505") throw Object.assign(new Error("email already registered"), { code: "EMAIL_TAKEN" });
        throw error;
      }
    },
    async getAccountByEmail(email) { const result = await pool.query("SELECT id,email,password_hash AS \"passwordHash\" FROM owner_accounts WHERE email=$1", [email]); return result.rows[0] || null; },
    async getAccount(id) { const result = await pool.query("SELECT id,email,password_hash AS \"passwordHash\" FROM owner_accounts WHERE id=$1", [id]); return result.rows[0] || null; },
    async claimStore(accountId, store) {
      try {
        const result = await pool.query("INSERT INTO owner_store_claims(id,account_id,key_hash,cafe_name) VALUES($1,$2,$3,$4) RETURNING id,account_id AS \"accountId\",key_hash AS \"keyHash\",cafe_name AS \"cafeName\",created_at AS \"createdAt\"", [store.id, accountId, store.keyHash, store.cafeName]);
        return result.rows[0];
      } catch (error) {
        if (error?.code === "23505") throw Object.assign(new Error("store already claimed"), { code: "STORE_CLAIMED" });
        throw error;
      }
    },
    async listStores(accountId) { const result = await pool.query("SELECT id,account_id AS \"accountId\",key_hash AS \"keyHash\",cafe_name AS \"cafeName\",created_at AS \"createdAt\" FROM owner_store_claims WHERE account_id=$1 ORDER BY created_at,id", [accountId]); return result.rows; },
    async getClaimByHash(keyHash) { const result = await pool.query("SELECT id,account_id AS \"accountId\",key_hash AS \"keyHash\",cafe_name AS \"cafeName\" FROM owner_store_claims WHERE key_hash=$1", [keyHash]); return result.rows[0] || null; },
    async getClaimForAccount(accountId, keyHash) { const result = await pool.query("SELECT id,account_id AS \"accountId\",key_hash AS \"keyHash\",cafe_name AS \"cafeName\" FROM owner_store_claims WHERE account_id=$1 AND key_hash=$2", [accountId, keyHash]); return result.rows[0] || null; },
    async createSession(session) { await pool.query("INSERT INTO owner_sessions(id,account_id,expires_at) VALUES($1,$2,$3)", [session.id, session.accountId, session.expiresAt]); },
    async getSession(id) { const result = await pool.query("SELECT id,account_id AS \"accountId\",expires_at AS \"expiresAt\" FROM owner_sessions WHERE id=$1", [id]); return result.rows[0] || null; },
    async deleteSession(id) { await pool.query("DELETE FROM owner_sessions WHERE id=$1", [id]); },
    async updatePasswordAndRevoke(accountId, passwordHash) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await client.query("UPDATE owner_accounts SET password_hash=$2 WHERE id=$1", [accountId, passwordHash]);
        await client.query("DELETE FROM owner_sessions WHERE account_id=$1", [accountId]);
        await client.query("COMMIT");
        return result.rowCount > 0;
      } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
    },
    async deleteAccount(accountId) { const result = await pool.query("DELETE FROM owner_accounts WHERE id=$1", [accountId]); return result.rowCount > 0; },
    async removeStore(accountId, storeId) { const result = await pool.query("DELETE FROM owner_store_claims WHERE account_id=$1 AND id=$2", [accountId, storeId]); return result.rowCount > 0; },
    async close() { await pool.end(); },
  };
}
