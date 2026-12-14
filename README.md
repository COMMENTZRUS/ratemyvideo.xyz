# RateMy.video (`ratemyvideo.xyz`)

Next.js app: marketing site plus a **dashboard** for **Privy login**, **Vercel Blob video uploads**, **review requests**, and **peer reviews** (same Privy app as Streamy works fine).

Canonical public origin is **`https://ratemy.video`** (`ratemyvideo.xyz`, `www.ratemyvideo.xyz`, and `www.ratemy.video` permanently 301-redirect to `https://ratemy.video`).

## If the live site looks blank or wrong

This repo deploys **Next.js** (App Router). A correct deployment always serves **`GET /api/health`** as JSON with `"stack":"nextjs"`.

1. **Check what you are actually hitting** (PowerShell):  
   `(Invoke-WebRequest "https://YOUR-DOMAIN/" -UseBasicParsing).Content`  
   - If you see `<div id="root"></div>` and `/assets/index-*.js`, that is a **Vite (or other) SPA**, not this Next app — your **custom domain is attached to the wrong Vercel project** (or wrong Cloudflare origin).
2. In **Vercel → the project that builds *this* Git repo** → **Settings → Domains**: add `ratemyvideo.xyz` / `www` here, and **remove the same domain** from any other project (e.g. an old Vite scaffold also named `ratemyvideo-xyz`).
3. Until DNS is fixed, use the **`*.vercel.app`** preview/production URL from the **correct** project — you should see the marketing hero, links, and `GET /api/health` returning JSON.

Wrong project symptoms: HTML title `ratemyvideo-xyz`, empty `#root`, **404 on `/api/health`**. This Next app uses `<main class="site">` on `/` and **200 + JSON** on `/api/health`.

## Quick start

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and `/dashboard`.

## Environment

Copy `.env.example` to `.env.local`. Important variables:

| Variable | Purpose |
|----------|---------|
| `NEXT_PUBLIC_PRIVY_APP_ID` | Privy client (replaces old `VITE_PRIVY_APP_ID`) |
| `PRIVY_APP_SECRET` | Server token verification |
| `REQUIRE_PRIVY_SERVER_VERIFICATION` | Set `true` in production when secret is set |
| `SESSION_SECRET` | HMAC for `rmv_session` cookie |
| `DATABASE_URL` | Postgres (Neon). Tables are prefixed `rmv_*` so the DB can be shared with other products |
| `BLOB_READ_WRITE_TOKEN` | Required for real uploads from the browser |

On **Vercel**, rename project env from `VITE_PRIVY_APP_ID` to `NEXT_PUBLIC_PRIVY_APP_ID`, and add the variables above for Production.

## User flow

1. Sign in with Privy, then **Create server session** on the dashboard.
2. Upload a video (Blob) and save metadata.
3. Publish a **review request** (goals + reviewer target count).
4. Other users open **Open requests**, watch the file, and submit **one review each**. When submission count reaches the target, the request status becomes `complete`.

## Trust, safety, and ops

- Rate limits on sensitive API routes (per-instance; upgrade to Redis/Upstash for scale).
- `POST /api/reports` for flagged review requests or other targets.
- `/admin` moderation queue when `RMV_ADMIN_PRIVY_USER_IDS` is set.
- `/privacy` and `/terms` are **placeholders** — replace with counsel-approved documents before fundraising diligence.

## Build

```bash
npm run build
npm start
```

## CI & smoke tests

GitHub Actions (`.github/workflows/ci.yml`) runs **lint**, **build**, and optional **`npm run smoke`**.

1. Repo **Settings → Secrets and variables → Actions**: add **`SMOKE_BASE_URL`** (e.g. `https://ratemy.video`).
2. Until that secret exists, smoke **skips** so CI stays green.
3. Local smoke: `npm run smoke -- http://127.0.0.1:3000` (server must be running).

Scheduled remote checks: `.github/workflows/smoke-scheduled.yml` (same `SMOKE_BASE_URL` secret).
