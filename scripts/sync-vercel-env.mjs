import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cwd = path.join(__dirname, "..");
const streamyRoot = path.join(cwd, "..", "streamy-rocks-react");
const rotateSession = process.argv.includes("--rotate-session");

function parseEnv(filePath) {
  const o = {};
  if (!fs.existsSync(filePath)) return o;
  for (const rawLine of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (/^[A-Z0-9_]+$/.test(key)) o[key] = val;
  }
  return o;
}

const prod = parseEnv(path.join(streamyRoot, ".env.streamy.prod"));
const dev = parseEnv(path.join(streamyRoot, ".env.streamy.dev"));

function addVar(name, value, targets) {
  if (!value) {
    console.log("skip empty:", name);
    return;
  }
  const payload = String(value).trimEnd();
  for (const t of targets) {
    const r = spawnSync("vercel", ["env", "add", name, t, "--force", "--yes"], {
      cwd,
      input: `${payload}\n`,
      encoding: "utf8",
      stdio: ["pipe", "inherit", "inherit"],
      shell: process.platform === "win32",
    });
    if (r.status !== 0) {
      console.error(`failed setting ${name} (${t})`);
      process.exit(r.status || 1);
    }
    console.log("set", name, t);
  }
}

// Public app ID can be shared across environments
const appId = prod.NEXT_PUBLIC_PRIVY_APP_ID || dev.NEXT_PUBLIC_PRIVY_APP_ID || "";
addVar("NEXT_PUBLIC_PRIVY_APP_ID", appId, ["production", "development"]);

// Production secrets stay strictly in production — NEVER copy prod secrets into development
addVar("DATABASE_URL", prod.DATABASE_URL, ["production"]);
addVar("PRIVY_APP_SECRET", prod.PRIVY_APP_SECRET, ["production"]);
addVar("BLOB_READ_WRITE_TOKEN", prod.BLOB_READ_WRITE_TOKEN, ["production"]);
addVar("REQUIRE_PRIVY_SERVER_VERIFICATION", "true", ["production"]);

// Dev secrets only come from dev env file
addVar("DATABASE_URL", dev.DATABASE_URL, ["development"]);
addVar("PRIVY_APP_SECRET", dev.PRIVY_APP_SECRET, ["development"]);
addVar("BLOB_READ_WRITE_TOKEN", dev.BLOB_READ_WRITE_TOKEN, ["development"]);

// Never rotate SESSION_SECRET silently (that logs out every active user)
if (rotateSession) {
  addVar("SESSION_SECRET", crypto.randomBytes(32).toString("hex"), ["production"]);
} else {
  console.log("skip SESSION_SECRET rotation (pass --rotate-session to intentionally rotate)");
}
