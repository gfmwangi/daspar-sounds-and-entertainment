# Contributing

Thank you for helping maintain DASPAR Sounds & Entertainment. Keep changes focused, preserve the established customer-site design, and verify behavior against the running implementation.

## Before changing code

- Read the [project README](README.md) and the relevant guides in [docs](docs/README.md).
- Check the existing tests and implementation before proposing a new behavior.
- Do not include production data, real administrator credentials, recovery keys, tokens, API keys, or database URLs in changes, test fixtures, screenshots, logs, or issue reports.
- Do not change hosting settings, DNS, production services, or make a deployment as part of a code contribution unless separately authorized.
- Do not add a license or change the project's licensing status without approval.

## Development requirements

- Node.js `>=24.0.0 <25`
- npm `11.19.0`
- PostgreSQL for backend and database integration work
- `pg_dump` and `pg_restore` only when exercising backup tooling

The repository `.npmrc` disables install scripts. Follow [Local setup](docs/LOCAL_SETUP.md), including the explicit esbuild rebuild required by this project.

## Change expectations

- Follow the existing JavaScript, SQL, and browser-side patterns; avoid unrelated formatting or refactors.
- Use parameterized SQL and explicit transaction boundaries for database writes.
- Add or update tests for behavior changes. Integration tests must use an isolated disposable database and synthetic data.
- Add a new numbered migration for schema changes. Never edit a migration that may already have been applied in a shared database.
- Keep error messages and UI status truthful. Do not claim an email was sent, an image was cleaned up, or a database change completed unless the corresponding operation confirms it.
- Update the relevant documentation when commands, endpoints, environment variables, schema, security controls, or deployment behavior change.
- Keep secrets server-side. Do not expose them through browser code or `VITE_*` variables.

## Verification

Run the narrow tests for the changed area, then the production build when appropriate:

```bash
node --test test/backup-restore.test.js
npm run build
```

The backend integration suite is destructive to its configured database. Read its database guard and [Local setup](docs/LOCAL_SETUP.md) before running `npm run test:backend`; use only a loopback PostgreSQL database whose name contains a separate `test` segment. Never point tests at production or a shared database.

Before submitting, run `git diff --check`, review `git status --short`, and confirm no generated output or private configuration was included. Do not commit credentials or generated production artifacts.


## Pull requests

Describe the user-visible or operational behavior changed, the tests actually run, any migration or environment requirements, and any remaining risks. Include screenshots only when useful; use neutral placeholders until genuine application screenshots are available, and never substitute product photography for screenshots.
