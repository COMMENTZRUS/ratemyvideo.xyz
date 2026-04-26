import { Pool } from "pg";
import { schemaSql } from "./schema";

let pool;
let schemaReady = false;

export function hasDatabase() {
  return Boolean(process.env.DATABASE_URL);
}

function getPool() {
  if (!pool) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL });
  }
  return pool;
}

export async function sql(query, params = []) {
  if (!hasDatabase()) {
    throw new Error("DATABASE_URL is not configured");
  }
  const p = getPool();
  if (!schemaReady) {
    await p.query(schemaSql);
    schemaReady = true;
  }
  return p.query(query, params);
}
