# ratemyvideo.xyz

Next.js app: marketing site plus a **dashboard** for **Privy login**, **Vercel Blob video uploads**, **review requests**, and **peer reviews** (same Privy app as Streamy works fine).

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

1. Repo **Settings → Secrets and variables → Actions**: add **`SMOKE_BASE_URL`** (e.g. `https://ratemyvideo.xyz`).
2. Until that secret exists, smoke **skips** so CI stays green.
3. Local smoke: `npm run smoke -- http://127.0.0.1:3000` (server must be running).

Scheduled remote checks: `.github/workflows/smoke-scheduled.yml` (same `SMOKE_BASE_URL` secret).
