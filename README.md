# Daspar Sounds and Entertainment

Responsive customer website and administrator workspace for Daspar Sounds and Entertainment, built with HTML5, CSS3, vanilla JavaScript, Vite, and Node.js/Express.

The customer experience presents DASPAR's electronics and public-address catalogue, services, delivery information, and contact options. The full-stack application adds a PostgreSQL-backed catalogue and owner-only administration tools.

## Approved hosting architecture

The approved deployment architecture separates the application tiers:

- Customer-facing frontend: GitHub Pages
- Backend and API: Render
- Database: Neon PostgreSQL
- Administrator interface: hosted by the Render backend service, not by GitHub Pages

GitHub Pages serves static customer files and does not execute Express or connect directly to PostgreSQL. The Pages frontend calls the cross-origin Render API through `VITE_API_BASE_URL`. Render must return credentialed CORS responses that allow the exact GitHub Pages origin, and it must set cookie/session options that are compatible with the cross-origin browser relationship. The Pages admin URLs are static-only visual pages and must not be presented as a working administrator interface. Administrator sign-in, setup, and protected dashboard access belong to the Render-hosted HTTPS application.

Administrator authentication has not been fully verified merely because this architecture is approved. CORS, HTTPS, cookie `Secure`/`SameSite` behavior, proxy forwarding, and Render-Neon database connectivity must be checked separately before administrator access is used.

## Business information

DASPAR supplies electronics and public-address (PA) systems, with countrywide delivery in Kenya. Services include PA systems, sound engineering, installation and maintenance, CCTV installation, speaker repairs, electrical and electronics maintenance, and electrical engineering.

Business email: `dasparent@outlook.com`. Phone: `+254 706 892 739` and `+254 745 494 350`. WhatsApp inquiries use `+254 745 494 350`. Business hours: Monday–Friday, 8:00 AM–7:00 PM; Saturday, 9:00 AM–6:30 PM; Sunday closed. Business location: Strowburg Building, Ground Floor, next to Safaricom Main Office, Eldoret CBD. Customers are welcome for walk-in visits.

## Application and data

- `client/` contains customer pages, admin pages, supplied brand/product images, CSS, and browser-side JavaScript.
- `server/` contains the Express API, PostgreSQL repository and migrations, secure session handling, rate limits, Cloudinary image-upload integration, and Resend email integration.
- `scripts/` contains catalogue rendering, Vite helpers, and the backend test runner; `test/` contains unit, client, integration, and security-boundary tests.
- PostgreSQL is required for the full-stack site. Migrations run at startup, and the existing 30 products and 10 categories are seeded once. Later product edits are preserved across restarts.
- Administrator passwords are scrypt-hashed. Sign-in uses opaque `HttpOnly` session cookies. There is no public registration endpoint.
- The first owner creates an account once through `/admin/setup.html` using a short-lived authorization token privately provided by DASPAR. The database permanently locks this setup after the first successful account creation. After signing in, the owner can view and save the one-time emergency recovery key in Account Settings.
- Account Settings permits the owner to view the recovery key only after verifying the current password; rotating it also requires the current password. Credential changes revoke sessions. The emergency recovery-key flow resets the password, revokes prior sessions, and rotates the key.
- Email/password recovery and inquiry email forwarding require Resend configuration. Without credentials, the site says no email was sent; when Resend accepts a request, the site says provider acceptance occurred but inbox delivery is not confirmed. The recovery key is the separate emergency option.
- Customer inquiries are stored in PostgreSQL and available in the protected Inquiries dashboard. Product image uploads require a configured Cloudinary account; until configured, the upload API reports that uploads are unavailable rather than claiming success.
- `server/scripts/backup-db.js` streams a custom-format PostgreSQL dump directly into AES-256-GCM encrypted output. `server/scripts/restore-db.js` requires an explicit destructive-operation confirmation, validates the encrypted backup, restores in a transaction, and removes its temporary plaintext dump.

## Documentation

- [Documentation index](docs/README.md)
- [Architecture](docs/ARCHITECTURE.md), [database and migrations](docs/DATABASE.md), and [API reference](docs/API.md)
- [Customer business information and requirements register](docs/CUSTOMER_BUSINESS_INFORMATION.md)
- [Local setup](docs/LOCAL_SETUP.md), [deployment](docs/DEPLOYMENT.md), and [administrator guide](docs/ADMIN_GUIDE.md)
- [Backup and restoration procedures](docs/BACKUPS_AND_RESTORATION.md)
- [Contributing](CONTRIBUTING.md), [security reporting](SECURITY.md), and [changelog](CHANGELOG.md)

## Local development

Requirements: Node.js `>=24.0.0 <25`, npm `11.19.0`, and PostgreSQL for backend development. The backup commands additionally require the PostgreSQL client utilities `pg_dump` and `pg_restore`.

1. Install dependencies and create a private environment file:

   ```powershell
   npm ci
   npm rebuild esbuild --ignore-scripts=false
   Copy-Item .env.example .env
   ```

2. In `.env`, set `DATABASE_URL` to a dedicated development database and set `SESSION_SECRET` to at least 32 random bytes. To test first-time setup, configure `ADMIN_SETUP_TOKEN` as a synthetic 32-byte base64url token and `ADMIN_SETUP_TOKEN_EXPIRES_AT` as a UTC ISO-8601 expiry no more than 14 days (336 hours) ahead. Do not commit `.env`, send secret values in chat, or point tests at production data. The local defaults permit `http://localhost:3000` and `http://127.0.0.1:3000`.

3. Start the backend and frontend in separate terminals:

   ```powershell
   npm run dev:backend
   npm run dev:frontend
   ```

   The backend listens on port 5000 by default. Vite serves the site on port 3000 and proxies `/api` to the backend. The first-owner setup page remains unavailable unless a valid temporary authorization token and expiry are configured. After setup, use `/admin/login.html`; the database setup lock remains permanent. For a public-page-only preview without the API, run `npm run dev:static`.

## Disposable backend integration tests

The backend integration suite requires `NODE_ENV=test` and refuses a non-loopback database or a database name without a separate `test` segment. Configure synthetic `TEST_ADMIN_EMAIL` and `TEST_ADMIN_PASSWORD` values and a synthetic `ADMIN_SETUP_TOKEN` with a future `ADMIN_SETUP_TOKEN_EXPIRES_AT` in the ignored local `.env`, point `DATABASE_URL` to a dedicated disposable test database, and run:

```bash
$env:NODE_ENV = "test"
npm run test:backend
Remove-Item Env:NODE_ENV
```

The tests alter and remove synthetic products, create a synthetic inquiry, and exercise administrator setup, authentication, password-verified recovery-key viewing/rotation/reset, session revocation, catalogue operations, content-signature upload rejection, the image cleanup queue, production HTTPS enforcement, and truthful email/storage failure behavior. Never use real administrator credentials or production data.

## Encrypted database backups

Set `BACKUP_ENCRYPTION_KEY` to a private 32-byte key represented as 64 hexadecimal characters. Generate one locally with `openssl rand -hex 32` and enter it directly in the appropriate private environment store; do not commit it, print it in logs, or reuse the same key in every environment. Optionally set `BACKUP_DIR` and `BACKUP_RETENTION_DAYS` (default `backups` and 30 days; allowed retention is 1–3650 days).

Create a backup with:

```bash
npm run db:backup
```

The result is a `.pgdump.enc` file. Keep that file and its decryption key separately in protected storage. Verify a backup without connecting to a database or restoring it:

```bash
npm run db:verify-backup -- "C:\secure\path\to\daspar-<timestamp>-<suffix>.pgdump.enc"
```

Verification authenticates and decrypts the encrypted file, then asks PostgreSQL's `pg_restore --list` to read the custom-format archive. It does not pass a database target or restore/clean flags, and it does not modify the encrypted file. A successful check confirms encryption integrity and archive readability; it does not prove that the database can be restored correctly or that the restored application will work. Perform a real restoration drill against an explicitly designated disposable database before relying on backups for recovery.

Restore only after independently verifying the configured database target. Restore replaces database objects and data in that database. The required confirmation must exactly match `RESTORE_DASPAR_DATABASE:<effective-host>/<database>`; it is checked against the same connection settings passed to `pg_restore`. For example, for a local test target using the default port:

```powershell
$env:RESTORE_CONFIRM = "RESTORE_DASPAR_DATABASE:127.0.0.1/daspar_test_isolated"
npm run db:restore -- "C:\secure\path\to\daspar-<timestamp>-<suffix>.pgdump.enc"
Remove-Item Env:RESTORE_CONFIRM
```

For a non-default port, include it in the effective-host part, for example `db.example.internal:5544/app_database`. IPv6 hosts with a non-default port use brackets, such as `[2001:db8::1]:5544/app_database`. If `hostaddr` is configured, its single resolved address is the effective host used for confirmation. Missing, malformed, service-based, or multi-host targets are rejected rather than guessed. The confirmation value is not logged.

The restore is transactional and aborts if the format, key, or authentication tag is invalid. It may still replace all application tables after a valid restore begins. Verify the restored application before reopening customer/admin traffic. Backup utilities receive parsed libpq connection settings rather than the full URL as a command argument: documented options such as TLS mode, CA/certificate paths, channel binding, and target-session settings are retained without placing the URL or credentials in process arguments. Utility diagnostics are bounded and redact connection details. An unsupported or repeated URL option is rejected rather than silently dropped. See PostgreSQL's [connection URI documentation](https://www.postgresql.org/docs/current/libpq-connect.html) and [libpq environment-variable reference](https://www.postgresql.org/docs/current/libpq-envars.html).

These scripts create encrypted files but do not upload them or schedule recurring backups. Many hosted application filesystems are temporary, so do not leave the only backup inside a running web service. Run the backup command from a secured operator machine with network access to the database, or transfer the encrypted file to a separate durable private backup location. Also enable the selected database provider's own backup/recovery capability. A backup command completing successfully does not, by itself, prove the file was copied off-host or that restoration has been tested.

This README documents backup procedures, not completed operations. No backup, verification, restore, migration, or database command was performed while reviewing this documentation. Recurring backups and production restoration drills are not established by the repository alone.

## Optional integrations

- `CLOUDINARY_URL`: private Cloudinary connection string for durable product-image uploads. Generated provider IDs are recorded in PostgreSQL before upload, then atomically removed from the cleanup queue when product-image metadata is saved. Confirmed image deletions are queued as `deletion`; failed or possibly late uploads are queued as `uncertain_upload`. A provider “not found” response completes an ordinary deletion, but uncertain uploads remain queued and are retried in case the upload appears later. If cleanup remains pending, the admin receives a warning rather than a false claim that remote images were removed.
- `RESEND_API_KEY`, `EMAIL_FROM`, and `CONTACT_RECIPIENT_EMAIL`: private email configuration for password-reset messages and inquiry notifications. Verify the sender/domain with the email provider before expecting real delivery.
- `PUBLIC_ORIGIN` and `CORS_ORIGINS`: exact website origins, with no wildcard entries. Production requires HTTPS and rejects non-HTTPS origins. Express returns HTTP 426 for plain-HTTP requests except the unauthenticated `/api/health` probe; the hosting proxy must terminate TLS and forward the correct `X-Forwarded-Proto` value.
- `DATABASE_SSL` and the PostgreSQL URL's `sslmode`: follow the selected database provider's connection/TLS instructions. Do not disable database TLS for a remote production database.
- `SESSION_SECRET`: private random value of at least 32 bytes. Changing it invalidates existing sessions and can make a previously encrypted recovery-key copy unavailable; the owner can rotate the key after signing in.

Keep all secret values in the host's private environment-variable settings. Never add them to browser JavaScript, `VITE_*` build variables, Git, screenshots, or public issue trackers.

## Build and run

- `npm run build:pages` creates the static GitHub Pages customer package. It does not run or authenticate against the Render API by itself.
- `npm run build` creates the production frontend in `dist/public/`.
- `npm start` starts Express on Render, applies pending migrations, connects to Neon PostgreSQL, and serves the API and any Render-hosted application pages. The process honors the host-provided `PORT` and listens on `0.0.0.0` in production. The readiness endpoint is `/api/health`.

Use Node.js 24, npm 11.19.0, and the project `.npmrc` security policy. For clean installs, run `npm ci` followed by `npm rebuild esbuild --ignore-scripts=false`. Build command: `npm run build`; start command: `npm start`; health-check path: `/api/health`.

## Render and Neon setup

The approved hosted architecture uses Render for the Node.js/Express backend and administrator pages, Neon PostgreSQL for database storage, and GitHub Pages for the static customer frontend.

1. Configure an approved Render Node.js web service for this repository. Set the build command to `npm ci && npm rebuild esbuild --ignore-scripts=false && npm run build`, the start command to `npm start`, and the health-check path to `/api/health`.
2. Configure a private Neon `DATABASE_URL` on the Render service. Use the Neon connection settings and TLS requirements appropriate to the selected role and connection mode. Production startup rejects missing or disabled PostgreSQL TLS.
3. Add the private application variables from the production environment list below. Keep `DATABASE_URL`, `SESSION_SECRET`, provider credentials, setup authorization, and backup keys out of Git and browser variables.
4. Configure exact HTTPS origins in `PUBLIC_ORIGIN` and `CORS_ORIGINS`. The GitHub Pages origin and Render origin are separate origins, so `CORS_ORIGINS` must explicitly allow Pages and credentialed cookies must use compatible HTTPS `Secure` and `SameSite` settings.
5. Before opening first-time setup, configure a short-lived private setup token and expiry on Render. Once `/api/health` succeeds, the authorized owner can open `/admin/setup.html` on Render, enter the privately provided token, and create the account.

This documentation does not establish that the Render service, Neon database, CORS policy, cookies, or administrator authentication has been fully verified. Those checks require separate operational confirmation.

### Owner-only first setup

The public setup page is protected by a temporary bearer token checked by the backend. Generate a new 32-byte token locally with Node.js, for example using `node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"`. Keep the output private. In Render's private Environment settings, set `ADMIN_SETUP_TOKEN` to that value and `ADMIN_SETUP_TOKEN_EXPIRES_AT` to a UTC ISO-8601 time within the next 14 days (336 hours). Provide the token to the business owner through a verified secure-sharing channel; do not put it in a URL, source file, public message, or screenshot. The owner enters it on the setup page, then chooses their own email and password. After successful setup, the database permanently locks initial setup; remove both temporary environment values from Render. A missing, invalid, or expired token fails closed, and the token is not needed for normal login.

## Production environment variables

Add these on the **application service**, using your chosen host's private environment settings. Do not put secret values in Git. Use the exact HTTPS origin after its domain is ready.

```text
NODE_ENV=production
SERVER_HOST=0.0.0.0
TRUST_PROXY_HOPS=1
PORT=<provided by the host; usually leave it host-managed>
DATABASE_URL=<private PostgreSQL connection URL from the selected host>
DATABASE_SSL=<follow the host/database TLS instructions; production needs TLS, and true requires a certificate trusted by Node>
SESSION_SECRET=<at least 32 random bytes, unique to production>
PUBLIC_ORIGIN=https://<your-final-domain>
CORS_ORIGINS=https://<your-final-domain>
COOKIE_SAME_SITE=lax
COOKIE_SECURE=true
SESSION_TTL_HOURS=12
ADMIN_SETUP_TOKEN=<temporary 32-byte base64url token; only while first setup is pending>
ADMIN_SETUP_TOKEN_EXPIRES_AT=<UTC ISO-8601 expiry within 14 days / 336 hours>
BACKUP_ENCRYPTION_KEY=<64 hexadecimal characters, stored separately from the backup>
BACKUP_DIR=<private durable directory only if running the manual backup command here>
BACKUP_RETENTION_DAYS=30
```

Add the following only when you have configured and tested the corresponding provider. Without these values, the feature reports its actual unavailable/not-sent status instead of claiming success:

```text
CLOUDINARY_URL=<private Cloudinary connection string>
RESEND_API_KEY=<private Resend API key>
EMAIL_FROM=<verified sender address>
CONTACT_RECIPIENT_EMAIL=dasparent@outlook.com
```

Do not set `ADMIN_SETUP_EMAIL`, `ADMIN_SETUP_PASSWORD`, `ADMIN_RESET_EMAIL`, or `ADMIN_RESET_PASSWORD` on a public host. Those variables are reserved for private CLI workflows; use the one-time website setup flow and the emergency recovery key instead.

Do not switch the production domain or advertise admin access until the selected host's database connection, HTTPS, setup lock, admin sign-in/logout, product changes, product uploads, inquiry storage, and recovery behavior have been verified. GitHub Pages remains a static-only deployment and is not the production host for this full-stack application.
