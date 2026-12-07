# Security Policy

## Supported code

Security reports should identify the affected revision and component. The repository currently defines its supported runtime as Node.js `>=24.0.0 <25`.

## Reporting a vulnerability

Do not disclose suspected vulnerabilities in a public issue, pull request, discussion, or screenshot. No private vulnerability-reporting channel is published in this repository. The repository owner must confirm the reporting channel, whether that is GitHub private vulnerability reporting, a dedicated address, or another private route; no address or route is invented here. Until the channel is confirmed, do not send a report to an unverified public endpoint. Do not send secrets, live customer data, or exploit payloads that affect third parties.

Include a concise impact description, affected files or endpoints, prerequisites, and a safe reproduction using synthetic data. Allow the maintainer to acknowledge and investigate before public disclosure. Do not test against production or other systems without explicit authorization.

## Operational security notes

- The approved architecture uses GitHub Pages for static customer assets, Render for the Express API and administrator pages, and Neon PostgreSQL for data. GitHub Pages does not provide API execution or database access, and this architecture alone does not establish secure administrator authentication; the Render API and cookie configuration must be independently verified.
- The first administrator account is for the authorized DASPAR business owner. Setup is single-use and permanently locked by database state after account creation; there is no public registration flow.
- Keep `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_SETUP_TOKEN`, `BACKUP_ENCRYPTION_KEY`, Cloudinary credentials, Resend credentials, and administrator bootstrap/reset values in private environment stores. Never place secrets in Git, browser bundles, `VITE_*` variables, logs, screenshots, or public support channels.
- Use HTTPS for production traffic and TLS for remote PostgreSQL. Use exact trusted origins, secure `HttpOnly` session cookies, and a correctly configured trusted proxy.
- Do not use production credentials or data in tests. Backend integration tests alter and clean database records and are guarded to require a loopback test database.
- Store encrypted backup files separately from their encryption keys. Verification is not a substitute for a restoration drill against a disposable database.

For setup and recovery controls, see [Deployment](docs/DEPLOYMENT.md), [Administrator guide](docs/ADMIN_GUIDE.md), and [Backups and restoration](docs/BACKUPS_AND_RESTORATION.md).
