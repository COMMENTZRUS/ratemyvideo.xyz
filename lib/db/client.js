import { Pool } from "pg";

const GLOBAL_POOL_KEY = "__rmvPgPool";

export function hasDatabase() {
  return Boolean(process.env.DATABASE_URL);
}

/**
 * Resolves the configured Postgres pool max size.
 * Defaults to 2 connections per serverless instance for Neon PgBouncer (`-pooler`) safety.
 */
export function resolvePgPoolMax() {
  const parsed = Number(process.env.PG_POOL_MAX);
  if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 50) {
    return Math.floor(parsed);
  }
  return 2;
}

function getPool() {
  if (!globalThis[GLOBAL_POOL_KEY]) {
    const pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: resolvePgPoolMax(),
      idleTimeoutMillis: 15_000,
      connectionTimeoutMillis: 10_000,
      query_timeout: 15_000,
      allowExitOnIdle: true,
    });
    pool.on("error", (err) => {
      console.error("[rmv pg pool error]", err?.message || err);
    });
    globalThis[GLOBAL_POOL_KEY] = pool;
  }
  return globalThis[GLOBAL_POOL_KEY];
}

/**
 * Execute a parameterized Postgres query with ZERO hot-path DDL or advisory locks.
 * Schema migrations run exclusively via `npm run db:migrate` (`scripts/db-migrate.mjs`).
 */
export async function sql(query, params = []) {
  if (!hasDatabase()) {
    throw new Error("DATABASE_URL is not configured");
  }
  return getPool().query(query, params);
}

/**
 * Run a callback inside an atomic Postgres transaction.
 * Callback receives a bound `txSql(query, params)` function.
 */
export async function withTransaction(fn) {
  if (!hasDatabase()) {
    throw new Error("DATABASE_URL is not configured");
  }
  const client = await getPool().connect();
  try {
    await client.query("begin");
    const result = await fn((q, params = []) => client.query(q, params));
    await client.query("commit");
    return result;
  } catch (err) {
    try {
      await client.query("rollback");
    } catch {
      // ignore rollback errors
    }
    throw err;
  } finally {
    client.release();
  }
}
