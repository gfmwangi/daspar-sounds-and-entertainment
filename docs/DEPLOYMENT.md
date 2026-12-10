# Deployment

This guide documents application requirements and repository build behavior for the approved architecture: GitHub Pages serves the static customer frontend, Render hosts the Express API and administrator pages, and Neon PostgreSQL stores data. It does not assert that hosted services are currently healthy or that administrator authentication is verified. Verify all host settings with the authorized DASPAR owner before changing service configuration, DNS, or publication state.

## Runtime requirements

- Node.js `>=24.0.0 <25`
- npm `11.19.0`
- PostgreSQL reachable from the application
- HTTPS termination and a trusted proxy configuration for production
- Private environment-variable storage

Production startup requires `NODE_ENV=production`, `SERVER_HOST=0.0.0.0`, a PostgreSQL URL with TLS (`sslmode=require`, `verify-ca`, or `verify-full`) or `DATABASE_SSL=true` with a Node-trusted certificate, an HTTPS `PUBLIC_ORIGIN`, and an HTTPS exact-origin `CORS_ORIGINS` allowlist. It requires a session secret of at least 32 bytes. `TRUST_PROXY_HOPS` must match the host's actual proxy chain; its production default is 1. Express rejects ordinary plain-HTTP requests with 426, except the health endpoint.

Do not disable TLS for a remote database. Do not expose a database URL, credential, setup token, backup key, or provider key in client code or the build environment.

## Build and start

The repository's production build and start commands are:

```bash
npm ci
npm rebuild esbuild --ignore-scripts=false
npm run build
npm start
```

`npm run build` renders the catalogue into the source page and uses Vite to write frontend files under `dist/public/`. `npm start` launches `server/server.js`; startup connects to PostgreSQL, applies migrations, seeds the catalogue once if needed, then serves the API and built pages from the same Express process. Configure the host's health check as `GET /api/health`; it returns 200 only when PostgreSQL responds and otherwise 503. Set the host-provided `PORT` to a value accepted by the application (1024–65535).

The server process handles `SIGTERM` and `SIGINT` for graceful shutdown and stops scheduled image cleanup and notification delivery before closing PostgreSQL connections. The notification outbox worker runs inside this API process; do not launch a separate worker process against the same application without an explicit deployment change.

## Required and optional settings

Use the [Local setup environment reference](LOCAL_SETUP.md#environment-reference) as the exhaustive variable inventory. At minimum configure private `DATABASE_URL` and `SESSION_SECRET`, `NODE_ENV=production`, `SERVER_HOST=0.0.0.0`, exact HTTPS `PUBLIC_ORIGIN` and `CORS_ORIGINS`, and TLS settings appropriate for the database provider. Configure `TRUST_PROXY_HOPS`, cookie settings, and a temporary owner setup token only when required.

Configure `CLOUDINARY_URL` only after approving and testing image storage. Configure `RESEND_API_KEY`, `EMAIL_FROM`, and `CONTACT_RECIPIENT_EMAIL` only after verifying the sender/domain and testing email behavior. `NOTIFICATIONS_ENABLED` defaults to `true`; set it to `false` to pause outbox delivery while retaining queued events. `NOTIFICATION_POLL_INTERVAL_MS` defaults to 5000 and accepts 1000–300000. Monitor notification backlog through the protected admin API. Keep the 32-byte backup encryption key separate from encrypted backup files.

## First-owner setup

The first account belongs to the authorized DASPAR business owner. No default administrator is created and there is no public registration. Before exposing setup, configure a short-lived private `ADMIN_SETUP_TOKEN` and `ADMIN_SETUP_TOKEN_EXPIRES_AT` no more than 14 days ahead. Share the token with the owner only through a verified secure channel. The owner creates their own account at `/admin/setup.html`; after setup succeeds, remove the temporary token variables. The database setup lock remains permanent. Do not create the owner's account yourself without explicit authorization.

After setup, verify owner sign-in/logout, account settings, catalogue reads and writes, inquiry visibility, and recovery-key storage. Confirm provider-dependent features only when the corresponding credentials are configured and a real test is approved. See [Administrator guide](ADMIN_GUIDE.md).

## GitHub Pages boundary

`.github/workflows/pages.yml` builds the Vite site on pushes to `main` and on manual workflow dispatch, using Node 24 and npm 11.19.0, then uploads `dist/public/` to GitHub Pages. `npm run build:pages` applies the configured project base path. The workflow currently passes a public `VITE_API_BASE_URL` value for an external API; this is not a secret and does not prove that the API host is healthy or that CORS permits Pages traffic.

GitHub Pages is static hosting. It does not run Express or PostgreSQL. The browser code disables admin sign-in and first setup on `github.io`; never represent the Pages admin UI as a secure administrator service. The customer frontend calls the cross-origin Render API, so Render must allow the exact GitHub Pages origin through credentialed CORS and must use cookie settings compatible with the browser relationship. HTTPS, the trusted proxy's `X-Forwarded-Proto` handling, Neon TLS, and administrator sign-in/logout must be checked independently. Same-origin hosting is possible as an alternative implementation pattern, but it is not the approved Pages/Render/Neon architecture.

The existing [GitHub Pages notes](../GITHUB_PAGES.md) contain repository-specific publishing references. Workflow configuration is not evidence of deployment status.

## Host configuration checklist

1. Confirm the approved split: GitHub Pages for customer assets, Render for Express and administrator pages, and Neon PostgreSQL for data.
2. Set reviewed build and start commands above, and health-check `/api/health`.
3. Add all private environment values through the host's secret environment facility. Do not put secret values in Git or CI build variables.
4. Configure HTTPS and the host proxy. Set `PUBLIC_ORIGIN`, `CORS_ORIGINS`, `TRUST_PROXY_HOPS`, and database TLS settings to the final, verified values.
5. Before owner setup, temporarily install a fresh setup token with expiry; remove it immediately after successful creation.
6. Verify migrations, health, authentication, catalogue persistence, inquiry behavior, and configured integrations. Do not advertise or redirect production traffic until the owner approves and checks the result.
7. Establish the host's own database backup/recovery capability and an off-host encrypted-backup procedure. This repository does not schedule recurring backups.

No Render dashboard, Neon database setting, DNS value, or deployment was changed by this documentation review. Provider-specific settings remain operational decisions for the authorized owner and must be independently confirmed.
