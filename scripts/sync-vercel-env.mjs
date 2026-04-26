import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import crypto from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const cwd = path.join(__dirname, "..");
const streamyRoot = path.join(cwd, "..", "streamy-rocks-react");

function parseEnv(filePath) {
  const o = {};
  if (!fs.existsSync(filePath)) return o;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)="(.*)"$/);
    if (m) o[m[1]] = m[2];
  }
  return o;
}

const prod = parseEnv(path.join(streamyRoot, ".env.streamy.prod"));
const dev = parseEnv(path.join(streamyRoot, ".env.streamy.dev"));

function pick(key) {
  const p = prod[key];
  const d = dev[key];
  if (p != null && String(p).length > 0) return p;
  if (d != null && String(d).length > 0) return d;
  return "";
}

/** Preview often requires a Git branch in non-interactive mode; production + dev cover prod site and `vercel dev`. */
const targets = ["production", "development"];

/** Pass secret via stdin so Neon URLs with `&` never hit the shell. */
function addVar(name, value) {
  if (!value) {
    console.log("skip empty:", name);
    return;
  }
  for (const t of targets) {
    const payload = typeof value === "string" ? value.trimEnd() : String(value);
    execSync(`vercel env add ${name} ${t} --force --yes`, {
      cwd,
      input: `${payload}\n`,
      stdio: ["pipe", "inherit", "inherit"],
      shell: true,
    });
    console.log("set", name, t);
  }
}

const appId = pick("NEXT_PUBLIC_PRIVY_APP_ID") || "cmof8po1c00ov0cl1e3qday71";
addVar("NEXT_PUBLIC_PRIVY_APP_ID", appId);
addVar("DATABASE_URL", pick("DATABASE_URL"));
addVar("PRIVY_APP_SECRET", pick("PRIVY_APP_SECRET"));
addVar("BLOB_READ_WRITE_TOKEN", pick("BLOB_READ_WRITE_TOKEN"));
const strict = pick("REQUIRE_PRIVY_SERVER_VERIFICATION");
if (strict) {
  addVar("REQUIRE_PRIVY_SERVER_VERIFICATION", strict);
}
addVar("SESSION_SECRET", crypto.randomBytes(32).toString("hex"));

try {
  execSync("vercel env rm VITE_PRIVY_APP_ID production --yes", { cwd, stdio: "inherit", shell: true });
  console.log("removed VITE_PRIVY_APP_ID production");
} catch {
  /* ignore */
}
