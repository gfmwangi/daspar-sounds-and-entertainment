# Architecture

## System overview

DASPAR is a multi-page customer website and owner-only administration workspace. The browser code is plain JavaScript with HTML and CSS, bundled by Vite. Express serves the built pages and JSON API in a full-stack deployment. PostgreSQL is the source of truth for live products, administrator sessions, inquiries, audit history, and upload-cleanup state.

```mermaid
flowchart LR
  Browser[Customer or owner browser]
  Pages[Static HTML CSS and JavaScript]
  API[Express application]
  DB[(PostgreSQL)]
  Cloudinary[Cloudinary image storage]
  Resend[Resend email API]
  Pages -->|cross-origin configured API URL| API
  API --> DB
  API -->|optional product image upload and cleanup| Cloudinary
  API -->|transactional outbox worker| Resend
```

## Repository areas

- `client/`: customer pages (`index.html`, `products.html`, `services.html`, `delivery.html`, `contact.html`), admin pages under `admin/`, browser scripts, styles, and supplied assets.
- `client/src/data/products.js`: bundled catalogue baseline, including 30 products and 10 categories. `scripts/render-catalogue.mjs` renders the baseline into the product page during build.
- `server/app.js`: Express middleware, health route, API mounting, static page serving, and error handling.
- `server/routes/`: public catalogue/contact operations and administrator operations.
- `server/db/`: PostgreSQL pool, repository methods, migrations, and one-time catalogue seeding.
- `server/security/`, `server/middleware/`, and `server/services/`: sessions, setup authorization, request throttling, upload validation, authentication, email, and Cloudinary cleanup.
- `server/scripts/`: migration, private CLI account maintenance, and encrypted backup/restore utilities.
- `scripts/`: build helpers, local Vite helper, and serialized Node test runner.
- `test/`: Node test-runner unit, client, integration, and security behavior tests.

## Request and data flow

1. Vite serves `client/` during development and proxies `/api` to `BACKEND_URL`, defaulting to `http://localhost:5000`. In the approved deployed architecture, GitHub Pages serves static customer assets and calls the cross-origin Render Express API; the Render service connects to Neon PostgreSQL and may serve the administrator pages.
2. The public catalogue starts with bundled products and categories. When the API returns valid arrays, those results replace the baseline, including valid empty arrays. If the API is unavailable or invalid, the bundled baseline remains visible.
3. Admin pages request the session and protected resources from the API. The dashboard remains hidden until server-side session verification and protected data loading both succeed. Authorization is enforced by middleware, not by hidden browser controls.
4. PostgreSQL initialization pings the database, applies pending migrations, and seeds the initial catalogue once under a stable seed key. Later startup does not overwrite catalogue edits.
5. Image bytes are validated in a private temporary directory and sent to Cloudinary only when configured. PostgreSQL records provider IDs and manages durable cleanup queues/reservations.
6. Enquiry and order lifecycle changes enqueue notification rows in the same PostgreSQL transaction as the business event. A bounded background worker claims rows with row locks and delivers them through the shared Resend transport; provider failures retry independently and do not roll back business data.
7. Protected dashboard and reporting endpoints aggregate product, service, enquiry, order, notification, and activity data in PostgreSQL. Period inputs are UTC-bounded and parameterized; payment-confirmed revenue is unavailable because payment records are not modeled.

## Authentication and trust boundaries

- Passwords use Node.js `scrypt`; passwords are not stored in plaintext.
- Sessions use random opaque tokens in an `HttpOnly` cookie. Only an HMAC hash of the token is stored in PostgreSQL. Cookies are secure in production and use the configured SameSite policy.
- Mutating administrator actions require a valid session and a trusted request origin. CORS is credentialed and restricted to configured exact origins. Because Pages and Render are different origins, the Render API must permit the exact Pages origin and the browser cookie must use compatible `Secure` and `SameSite` settings.
- First setup additionally requires a temporary bearer token and expiry. Database locking permanently prevents public setup after the first account is created.
- Production rejects ordinary HTTP requests with `426`, except the unauthenticated `/api/health` probe; `X-Forwarded-Proto` is trusted according to `TRUST_PROXY_HOPS`.
- Express applies Helmet headers, disables `x-powered-by`, limits JSON/form bodies, adds request IDs, disables caching for admin API and HTML pages, and sanitizes error responses.

## Optional integrations

Cloudinary is server-side storage for durable product images. Resend sends immediate one-time administrator password-reset emails and asynchronous enquiry/order notifications from the PostgreSQL outbox. Missing email configuration leaves notifications queued for bounded retries; it does not block saving an enquiry or order. Provider acceptance does not confirm final inbox delivery.

## Hosting distinction

The approved deployment architecture is GitHub Pages for static customer assets, Render for the Express API and administrator pages, and Neon PostgreSQL for data. Pages cannot execute Express or access PostgreSQL directly. Cross-origin browser requests require exact CORS allowlisting and compatible credentialed-cookie settings; the TLS proxy and `X-Forwarded-Proto` handling must also be correct. Repository workflow configuration is not evidence that Render, Neon, CORS, cookies, or administrator authentication has been verified. Same-origin hosting remains an implementation alternative, not the approved production architecture.
