#!/usr/bin/env node
/**
 * Build/CI database migration runner for ratemyvideo.xyz (`rmv_*` schema).
 * Runs DDL strictly out-of-band (never on cold-start API request hot paths)
 * using DATABASE_URL_UNPOOLED (preferred for Neon direct DDL) or DATABASE_URL.
 * Skips DDL entirely when the SHA-256 of `schemaSql` is already recorded in `rmv_schema_migrations`.
 */
import { createHash } from "node:crypto";
import { Client } from "pg";
import { schemaSql } from "../lib/db/schema.js";

const connectionString = String(
  process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL || "",
).trim();

if (!connectionString) {
  console.log("[db:migrate] DATABASE_URL not set — skipping schema migration.");
  process.exit(0);
}

const RMV_MIGRATION_LOCK_KEY = 8842103;
const schemaVersion = createHash("sha256").update(schemaSql, "utf8").digest("hex");
const client = new Client({ connectionString, connectionTimeoutMillis: 15_000 });

try {
  await client.connect();
  await client.query("begin");
  await client.query("set local lock_timeout = '5s'");
  await client.query("set local statement_timeout = '30s'");
  await client.query("select pg_advisory_xact_lock($1)", [RMV_MIGRATION_LOCK_KEY]);

  const tblRes = await client.query("select to_regclass('rmv_schema_migrations') as tbl");
  if (tblRes.rows[0]?.tbl) {
    const applied = await client.query(
      "select 1 from rmv_schema_migrations where version = $1 limit 1",
      [schemaVersion],
    );
    if (applied.rows.length > 0) {
      await client.query("commit");
      console.log(
        `[db:migrate] ratemyvideo.xyz (rmv_*) schema unchanged (${schemaVersion.slice(0, 12)}) — skipping DDL.`,
      );
      process.exit(0);
    }
  } else {
    await client.query(
      `create table if not exists rmv_schema_migrations (
         version text primary key,
         applied_at timestamptz default now()
       )`,
    );
  }

  await client.query(schemaSql);
  await client.query(
    "insert into rmv_schema_migrations (version) values ($1) on conflict (version) do nothing",
    [schemaVersion],
  );
  await client.query("commit");
  console.log(
    `[db:migrate] ratemyvideo.xyz (rmv_*) schema & indexes applied cleanly (${schemaVersion.slice(0, 12)}).`,
  );
} catch (err) {
  try {
    await client.query("rollback");
  } catch {
    // ignore rollback error
  }
  console.error("[db:migrate] migration failed:", err?.message || err);
  process.exit(1);
} finally {
  await client.end().catch(() => {});
}
