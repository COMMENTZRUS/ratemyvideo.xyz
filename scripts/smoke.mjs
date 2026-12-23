/**
 * HTTP smoke checks against a deployed (or local) base URL.
 * Usage: SMOKE_BASE_URL=https://ratemyvideo.xyz npm run smoke
 *        npm run smoke -- http://127.0.0.1:3000
 * Set SMOKE_STRICT=true to fail when SMOKE_BASE_URL is missing or ecosystem allGreen is false.
 */
function baseUrl() {
  const fromEnv = (process.env.SMOKE_BASE_URL || "").trim();
  if (fromEnv) return fromEnv.replace(/\/$/, "");
  const arg = process.argv[2];
  if (arg) return String(arg).replace(/\/$/, "");
  return "";
}

async function fetchWithTimeout(url) {
  return fetch(url, { signal: AbortSignal.timeout(10_000) });
}

async function assertOk(name, res, expect = 200) {
  if (res.status !== expect) {
    const t = await res.text().catch(() => "");
    throw new Error(`${name}: expected ${expect}, got ${res.status} ${t.slice(0, 200)}`);
  }
}

async function main() {
  const strict = String(process.env.SMOKE_STRICT || "").toLowerCase() === "true";
  const base = baseUrl();
  if (!base) {
    if (strict) {
      throw new Error("SMOKE_BASE_URL is required when SMOKE_STRICT=true");
    }
    console.log("smoke: no SMOKE_BASE_URL or argv — skipping.");
    process.exit(0);
  }

  console.log("smoke: base =", base);

  const home = await fetchWithTimeout(`${base}/`);
  await assertOk("GET /", home);

  const health = await fetchWithTimeout(`${base}/api/health`);
  await assertOk("GET /api/health", health);
  const hj = await health.json();
  if (!hj.ok || hj.stack !== "nextjs") {
    throw new Error("GET /api/health: unexpected response payload");
  }
  console.log("smoke: health =", { service: hj.service, database: hj.database });

  for (const route of ["/discover", "/how-it-works", "/privacy", "/terms"]) {
    const r = await fetchWithTimeout(`${base}${route}`);
    await assertOk(`GET ${route}`, r);
  }

  const discoverVideos = await fetchWithTimeout(`${base}/api/discover/videos`);
  await assertOk("GET /api/discover/videos", discoverVideos, 200);
  const dvj = await discoverVideos.json();
  if (!Array.isArray(dvj?.videos)) {
    throw new Error("GET /api/discover/videos: expected JSON array videos");
  }

  const reviewTemplates = await fetchWithTimeout(`${base}/api/review-templates`);
  await assertOk("GET /api/review-templates", reviewTemplates, 200);
  const rtj = await reviewTemplates.json();
  if (!Array.isArray(rtj?.templates)) {
    throw new Error("GET /api/review-templates: expected JSON array templates");
  }

  const sessionRes = await fetchWithTimeout(`${base}/api/session`);
  if (sessionRes.status !== 200 && sessionRes.status !== 401) {
    const t = await sessionRes.text().catch(() => "");
    throw new Error(`GET /api/session: expected 200 or 401, got ${sessionRes.status} ${t.slice(0, 200)}`);
  }
  const sj = await sessionRes.json();
  if (typeof sj?.ok !== "boolean") {
    throw new Error("GET /api/session: expected JSON payload with boolean ok");
  }

  const eco = await fetchWithTimeout(`${base}/api/ecosystem/status`);
  await assertOk("GET /api/ecosystem/status", eco);
  const ej = await eco.json();
  if (!ej.ok) throw new Error("GET /api/ecosystem/status: json.ok is false");
  console.log("smoke: ecosystem =", {
    allGreen: ej.allGreen,
    commentProtocol: ej.commentProtocol?.ok,
    panorama: ej.panorama?.playbackOk,
    solana: ej.solana?.treasuryBalanceOk,
  });
  if (strict && !ej.allGreen) {
    throw new Error("GET /api/ecosystem/status: allGreen is false in strict mode");
  }

  console.log("smoke: all checks passed");
}

main().catch((e) => {
  console.error("smoke: FAILED", e?.message || e);
  process.exit(1);
});
