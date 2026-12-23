import { Pool } from "pg";
import { schemaSql } from "./schema.js";

let pool;
let schemaReady = false;
let schemaInitPromise = null;

export function hasDatabase() {
  return Boolean(process.env.DATABASE_URL);
}

const SCHEMA_ADVISORY_LOCK_KEY = 8842103;

function getPool() {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      max: Number(process.env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 10_000,
    });
    pool.on("error", (err) => {
      console.error("[rmv pg pool error]", err?.message || err);
    });
  }
  return pool;
}

async function ensureSchema(p) {
  if (schemaReady) return;
  if (!schemaInitPromise) {
    schemaInitPromise = (async () => {
      const client = await p.connect();
      let locked = false;
      try {
        await client.query("select pg_advisory_lock($1)", [SCHEMA_ADVISORY_LOCK_KEY]);
        locked = true;
        await client.query(schemaSql);
        schemaReady = true;
      } finally {
        if (locked) {
          try {
            await client.query("select pg_advisory_unlock($1)", [SCHEMA_ADVISORY_LOCK_KEY]);
          } catch {
            // ignore unlock errors if connection dropped
          }
        }
        client.release();
      }
    })().catch((err) => {
      schemaInitPromise = null;
      throw err;
    });
  }
  await schemaInitPromise;
}

export async function sql(query, params = []) {
  if (!hasDatabase()) {
    throw new Error("DATABASE_URL is not configured");
  }
  const p = getPool();
  await ensureSchema(p);
  return p.query(query, params);
}

/**
 * Run a callback inside an atomic Postgres transaction.
 * Callback receives a bound `txSql(query, params)` function.
 */
export async function withTransaction(fn) {
  if (!hasDatabase()) {
    throw new Error("DATABASE_URL is not configured");
  }
  const p = getPool();
  await ensureSchema(p);
  const client = await p.connect();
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
