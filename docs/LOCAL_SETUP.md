# Local Setup

## Requirements

- Node.js `>=24.0.0 <25` (verified in `package.json`)
- npm `11.19.0` (verified by the `packageManager` field)
- PostgreSQL for the Express API and backend tests
- PostgreSQL client tools `pg_dump` and `pg_restore` for backup/restore commands

The repository `.npmrc` sets `ignore-scripts=true`. The project explicitly rebuilds esbuild after dependency installation; do not omit that step on a clean install.

## Install

From the repository root in PowerShell:

```powershell
npm ci
npm rebuild esbuild --ignore-scripts=false
Copy-Item .env.example .env
```

The `.env` file is private and ignored by Git. Never paste secrets into chat or commit `.env`.

## Configure a development database

Create a dedicated local PostgreSQL database using your normal PostgreSQL administration workflow. Do not use production or customer data. Set these required values in `.env`:

```text
NODE_ENV=development
DATABASE_URL=postgresql://<local-user>:<local-password>@127.0.0.1:5432/<development-database>
DATABASE_SSL=false
SESSION_SECRET=<at-least-32-random-bytes>
```

Use a unique random `SESSION_SECRET` for this environment. The example file configures local origins `http://localhost:3000` and `http://127.0.0.1:3000`, with backend port 5000. The database server and database must already exist and accept the configured connection.

Optional first-owner setup requires `ADMIN_SETUP_TOKEN` and `ADMIN_SETUP_TOKEN_EXPIRES_AT`. Configure a synthetic token only in a local private environment, set its UTC expiry within the supported 14-day window, and remove it after testing. The authorized DASPAR business owner is the intended initial administrator in actual operation.

## Run locally

Start the backend and Vite frontend in separate terminals:

```powershell
npm run dev:backend
npm run dev:frontend
```

The backend defaults to `http://127.0.0.1:5000`; Vite serves on port 3000 and proxies `/api` to `http://localhost:5000`. Open `http://localhost:3000/`. Backend startup applies migrations and seeds the initial catalogue if it has not already been seeded.

For a static-only local preview, use `npm run dev:static`. It does not provide Express authentication or database-backed admin behavior. `npm start` runs the production server entry point and expects a built frontend; use the build/run sequence in [Deployment](DEPLOYMENT.md) when testing that path.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev:backend` | Watch and restart the Express server. |
| `npm run dev:frontend` | Render the catalogue HTML and start Vite with API proxy. |
| `npm run dev:static` | Start a static Vite preview without the API service. |
| `npm run build` | Render the catalogue HTML and build production frontend to `dist/public/`. |
| `npm run build:pages` | Build static GitHub Pages output using the configured Pages base path. |
| `npm run preview:static` | Preview the Vite build. |
| `npm run db:migrate` | Apply pending PostgreSQL migrations using `DATABASE_URL`. |
| `npm run test:backend` | Run all discovered `*.test.js` files serially with Node's test runner. |
| `node --test test/backup-restore.test.js` | Run the focused backup/restore unit suite. |

The complete command list is defined in `package.json`.

## Backend integration tests

Backend integration tests can alter products and services, insert inquiries and lifecycle records, create synthetic orders, notes and notification outbox records, exercise setup/authentication, and clean synthetic records. Their main API suite refuses to proceed unless `NODE_ENV=test`, the configured database hostname is loopback, and its name contains a separate `test` segment. It also requires synthetic `TEST_ADMIN_EMAIL` and `TEST_ADMIN_PASSWORD` values. Some focused migration tests have an even stricter hard-coded target: `127.0.0.1:5432/daspar_test_isolated` with migrations 001–013 applied.

Use only a dedicated disposable database and synthetic credentials. Verify the target before running the suite. Never run these tests against production or a shared database.

```powershell
$env:NODE_ENV = "test"
npm run test:backend
Remove-Item Env:NODE_ENV
```

Also set the synthetic test administrator values privately in `.env` before the command. Do not use a real owner's credentials. If a test command fails its safety guard, do not bypass the guard; correct the isolated test configuration.

## Environment reference

The complete application configuration is loaded by `server/config.js`; backup tools and Vite helpers also read the variables below. `.env.example` documents the normal local values.

| Variable | Use |
| --- | --- |
| `NODE_ENV` | `development`, `test`, or `production`; defaults to `development`. |
| `PORT` | Express port, default 5000, valid range 1024–65535. Vite helper scripts also use it when relevant. |
| `SERVER_HOST` | Listen host; local default `127.0.0.1`, production must be `0.0.0.0`. |
| `TRUST_PROXY_HOPS` | Trusted proxy count, integer 0–5; production defaults to 1. Configure to match the real proxy chain. |
| `DATABASE_URL` | Required PostgreSQL connection URL. Keep it private. |
| `DATABASE_SSL` | `true` enables certificate validation in `pg`; production still requires TLS by a supported URL `sslmode` or this option. |
| `SESSION_SECRET` | Required random value of at least 32 UTF-8 bytes; used for session token HMAC and recovery-key encryption. |
| `PUBLIC_ORIGIN` | Exact website origin (scheme and host only); production requires HTTPS. |
| `CORS_ORIGINS` | Comma-separated exact origins; production requires HTTPS entries and no wildcard. Development defaults to localhost origins. |
| `COOKIE_SAME_SITE` | `lax`, `strict`, or `none`; default `lax`. |
| `COOKIE_SECURE` | Enables secure cookies outside production; production forces secure cookies. |
| `SESSION_TTL_HOURS` | Session lifetime, 1–168 hours; default 12. |
| `LOGIN_WINDOW_SECONDS`, `LOGIN_MAX_ATTEMPTS` | Login rate-limit window and per-email attempt limit; defaults 900 seconds and 5 attempts. |
| `CONTACT_WINDOW_SECONDS`, `CONTACT_MAX_ATTEMPTS` | Inquiry rate-limit window and production limit; defaults 900 seconds and 5. Development has a minimum allowance of 20. |
| `ADMIN_SETUP_TOKEN`, `ADMIN_SETUP_TOKEN_EXPIRES_AT` | Temporary first-owner setup authorization and expiry. The token must be 32 random bytes encoded as 43-character base64url; expiry must be in the future and no more than 14 days ahead. Never expose the token. |
| `CLOUDINARY_URL` | Optional private Cloudinary credentials for product image uploads and remote cleanup. |
| `RESEND_API_KEY`, `EMAIL_FROM`, `CONTACT_RECIPIENT_EMAIL` | Optional Resend email integration settings. Recipient defaults to the DASPAR business email in `.env.example`. |
| `NOTIFICATIONS_ENABLED` | Enables the scheduled database-outbox worker; accepts `true` or `false`, defaults to `true`. Disabled mode retains queued records without delivery. |
| `NOTIFICATION_POLL_INTERVAL_MS` | Worker polling interval, 1,000–300,000 ms; defaults to 5,000 ms. |
| `BACKUP_ENCRYPTION_KEY` | Required only for backup/restore; exactly 64 hexadecimal characters representing 32 bytes. |
| `BACKUP_DIR` | Backup output directory relative to project root unless absolute; default `backups`. |
| `BACKUP_RETENTION_DAYS` | Encrypted-backup retention used when creating backups; integer 1–3650, default 30. |
| `RESTORE_CONFIRM` | One-command destructive restore confirmation; do not save as a persistent environment setting. |
| `ADMIN_SETUP_EMAIL`, `ADMIN_SETUP_PASSWORD` | Private one-time `npm run admin:create` CLI inputs only. Never set on a public host. |
| `ADMIN_RESET_EMAIL`, `ADMIN_RESET_PASSWORD` | Private `npm run admin:reset` CLI inputs only. Never set on a public host. |
| `TEST_ADMIN_EMAIL`, `TEST_ADMIN_PASSWORD` | Synthetic integration-test fixture values; never real credentials. |
| `BACKEND_URL` | Optional Vite proxy target; defaults to `http://localhost:5000`. |
| `VITE_API_BASE_URL` | Optional API base URL compiled into browser code; it is public configuration, never a secret. |
| `PAGES_BASE_PATH` | Vite base path; `scripts/build-pages.mjs` sets the repository Pages path automatically for `npm run build:pages`. |

PostgreSQL backup utilities accept documented libpq URL options and selected `PG*` environment values. They reject ambiguous, repeated, unsupported, service-based, or multi-host restore targets rather than silently dropping connection settings. Consult [Backup and restoration](BACKUPS_AND_RESTORATION.md) before using them.

## Troubleshooting

- Missing `DATABASE_URL` or a short `SESSION_SECRET` prevents server startup.
- If `esbuild` is unavailable after `npm ci`, run `npm rebuild esbuild --ignore-scripts=false`.
- If admin sign-in controls remain disabled, confirm that the backend is reachable and the setup status request succeeds. On GitHub Pages, admin sign-in and setup are intentionally disabled.
- If requests fail CORS checks, configure the exact browser origin in `CORS_ORIGINS`; do not use `*`.
- If Cloudinary or Resend is unset, the corresponding feature remains unavailable. Do not infer success from a local UI action.
