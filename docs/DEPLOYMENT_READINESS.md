# Deployment Readiness & Production Protection

**Date:** 2026-12-20  
**Status:** Ready for owner review — **DO NOT deploy automatically.**

---

## 1. Existing Deployment Architecture (Preserved)
- Single-service Docker image (`Dockerfile`) building `frontend/dist` and running `node backend/src/server.js` on `0.0.0.0:$PORT` (default `4000`).
- Health check endpoint: `GET /api/health` (`200 { ok: true, db: 'up' }` / `503` if DB unreachable).
- Persistent SQLite disk mount: `/data/parking.db` (Render Blueprint `render.yaml`, Railway `railway.json`).
- Graceful shutdown on `SIGTERM` / `SIGINT` closes HTTP server, clears backup timer, and closes SQLite cleanly.
- Optional Cloudflare Worker static/proxy frontend (`cloudflare/worker.mjs`) forwards `/api/*` same-origin including cookies, headers, and bodies without following redirects.

## 2. Required Production Environment Variables
| Variable | Required | Purpose |
|----------|----------|---------|
| `NODE_ENV` | **Yes** | Must be `production` (enforces JWT, access, CSP, HSTS, Secure cookie guards). |
| `JWT_SECRET` | **Yes** | Random secret ≥ 32 chars (do **not** rotate existing secret unless intentional — invalidates active sessions). |
| `SEED_ADMIN_PASSWORD` | Fresh DB only | ≥ 12 chars, not `Admin@123`. Ignored on already-seeded DBs. |
| `DB_PATH` | **Yes** | `/data/parking.db` on persistent volume. |
| `OPEN_ACCESS` | **Yes** | Must be `false`. |
| `NO_LOGIN` | **Yes** | Must be `false`. |
| `BACKUP_DIR` | Recommended | `/data/backups` (persistent volume). |
| `BACKUP_SCHEDULE_HOURS` | Recommended | e.g. `24` for daily automatic online SQLite backups. |
| `BACKUP_RETENTION_DAYS` | Optional | Default `30`. |
| `BACKUP_KEEP_MIN` | Optional | Default `7`. |
| `CORS_ORIGINS` | Optional | Comma-separated allow-list if UI is hosted on a separate origin. Empty = strict same-origin. |
| `COOKIE_SECURE` | Optional | Defaults to `true` in production / HTTPS. |
| `MPESA_*` | Optional | Safaricom Daraja credentials + `MPESA_CALLBACK_TOKEN` when enabling STK push. |

## 3. Pre-Deployment Checklist (No Secrets Exposed)
1. Confirm persistent disk is mounted at `/data` and `parking.db` already exists (if upgrading production).
2. Take a manual pre-upgrade backup before deploying:
   ```bash
   node backend/scripts/backup-db.js
   ```
3. Verify the backup in an isolated temp DB:
   ```bash
   node backend/scripts/restore-test.js /data/backups/<latest>.db
   ```
4. Confirm environment variables above are set in Render/Railway (never commit `.env`).
5. Deploy updated branch image manually after owner approves PR.
6. Post-deploy verification:
   - `GET /api/health` returns `200 { ok: true, db: 'up' }`.
   - Confirm `Content-Security-Policy` header is present on responses.
   - Sign in as Administrator (verifies HttpOnly `ma_session` + `ma_csrf` cookies work over HTTPS).
   - Open `/backups`, confirm DB integrity is `OK`, FK violations `0`, and financial reconciliation matches pre-deploy snapshot.
   - Verify browser console reports zero CSP violations across Dashboard, Entry, Exit, Payments, Reports, and PDF Share preview.

## 4. Rollback Plan
1. Schema changes in this release are strictly additive (`users.token_version`, `revoked_tokens`, `idempotency_keys`, `backup_logs`, and 2 indexes). The previous app binary can run safely against the upgraded database without dropping tables or losing data!
2. If rollback is needed, redeploy the previous commit (`a30f7ddb013d563d63659589345ddfbea2abaa23`) in Render/Railway.
3. Only restore `parking.db` from the pre-upgrade backup if data corruption is observed (following `docs/BACKUP_AND_RESTORE.md`).

## 5. Remaining Limitations
- Local persistent-disk backups should be paired with off-site encrypted replication for disaster recovery.
- Verify reverse-proxy HTTPS headers (`X-Forwarded-Proto: https`) so `Secure` cookies are always emitted on production TLS termination (`trust proxy` is already set to `1`).

## 6. Items Requiring Owner Authorization
- Approval to merge PR into `main`.
- Approval to trigger manual production deployment.
- Approval of backup schedule (`BACKUP_SCHEDULE_HOURS`) and off-site storage policy.
