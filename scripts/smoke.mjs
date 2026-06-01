/**
 * HTTP smoke checks against a deployed (or local) base URL.
 * Usage: SMOKE_BASE_URL=https://ratemyvideo.xyz npm run smoke
 *        npm run smoke -- http://127.0.0.1:3000
 * If SMOKE_BASE_URL is unset and no argv, exits 0 (skip) so CI passes until you add a secret.
 */
function baseUrl() {
  const fromEnv = (process.env.SMOKE_BASE_URL || "").trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  const arg = process.argv[2];
  if (arg) return String(arg).replace(/\/$/, "");
  return "";
}

async function assertOk(name, res, expect = 200) {
  if (res.status !== expect) {
    const t = await res.text().catch(() => "");
    throw new Error(`${name}: expected ${expect}, got ${res.status} ${t.slice(0, 200)}`);
  }
}

async function main() {
  const base = baseUrl();
  if (!base) {
    console.log("smoke: no SMOKE_BASE_URL or argv — skipping (set secret in GitHub for production checks).");
    process.exit(0);
  }

  console.log("smoke: base =", base);

  const home = await fetch(`${base}/`);
  await assertOk("GET /", home);

  const health = await fetch(`${base}/api/health`);
  await assertOk("GET /api/health", health);
  const hj = await health.json();
  if (!hj.ok) throw new Error("GET /api/health: json.ok is false");
  console.log("smoke: health =", { service: hj.service, warningCount: (hj.warnings || []).length });

  const privacy = await fetch(`${base}/privacy`);
  await assertOk("GET /privacy", privacy);

  const terms = await fetch(`${base}/terms`);
  await assertOk("GET /terms", terms);

  const demo = await fetch(`${base}/demo`);
  await assertOk("GET /demo", demo);

  const eco = await fetch(`${base}/api/ecosystem/status`);
  await assertOk("GET /api/ecosystem/status", eco);
  const ej = await eco.json();
  if (!ej.ok) throw new Error("GET /api/ecosystem/status: json.ok is false");
  console.log("smoke: ecosystem =", {
    allGreen: ej.allGreen,
    commentProtocol: ej.commentProtocol?.ok,
    panorama: ej.panorama?.playbackOk,
    solana: ej.solana?.treasuryBalanceOk,
  });

  console.log("smoke: all checks passed");
}

main().catch((e) => {
  console.error("smoke: FAILED", e?.message || e);
  process.exit(1);
});
