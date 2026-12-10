# API Reference

The Express application serves an unversioned JSON API under `/api`; there is no `/v1` prefix. The production base URL is `https://daspar-sounds-and-entertainment.onrender.com`, and local development defaults to `http://127.0.0.1:5000`. Paths in this document are relative to the base URL. Routes are registered in `server/app.js`, `server/routes/public.js`, and `server/routes/admin.js`.

Unless stated otherwise, requests and responses use JSON (`Content-Type: application/json`). The product image upload endpoint uses `multipart/form-data`. Administrator authentication is cookie-based using `daspar_session`; there is no bearer-token authentication. Protected routes use the common administrator-session check; no finer-grained permission check is applied per route. The `role` is returned as account/session information but does not select endpoint access. The server sends `X-Request-Id` on requests; unexpected/global errors include that identifier in the JSON body. Configured CORS origins are exact-match and credentialed; the CORS middleware handles `OPTIONS` preflights, but no explicit API `OPTIONS` route is registered. Mutations protected by `requireTrustedOrigin` require an allowed `Origin`; in production a missing Origin is rejected, while non-production permits it. The JSON and URL-encoded body limits are 32 KiB.

## Complete route inventory

The public router is mounted at both `/api/public` and `/api`; the paired public paths below are separate usable paths. The admin router is mounted only at `/api/admin`. This inventory includes 75 explicitly registered method/path combinations: 14 public aliases, 60 admin paths (the two order-history aliases are separate paths), and the health route. Express also handles `HEAD` requests through each `GET` route when no explicit `HEAD` handler exists; these are implicit and not counted as separate registrations. No OpenAPI or Swagger specification exists in the repository. This Markdown reference remains the canonical API document; a second full endpoint specification would currently duplicate the route schemas and increase drift risk.

| Method | Path | Access / additional requirement | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Database-backed health check. |
| `GET` | `/api/public/products`; `/api/products` | Public | Product catalogue, optionally filtered. |
| `GET` | `/api/public/products/:id`; `/api/products/:id` | Public | Product details. |
| `GET` | `/api/public/categories`; `/api/categories` | Public | Product categories. |
| `GET` | `/api/public/services`; `/api/services` | Public | Active service catalogue. |
| `GET` | `/api/public/services/:id`; `/api/services/:id` | Public | Active service details. |
| `GET` | `/api/public/orders/track/:trackingToken`; `/api/orders/track/:trackingToken` | Public; opaque token and rate-limited | Customer order tracking. |
| `POST` | `/api/public/contact-inquiries`; `/api/contact-inquiries` | Public; trusted origin and rate-limited | Submit a customer inquiry. |
| `GET` | `/api/admin/setup/status` | Public | Check whether first-owner setup is complete. |
| `POST` | `/api/admin/setup` | Public; trusted origin, temporary setup authorization, rate-limited | Create the first administrator. |
| `POST` | `/api/admin/session` | Public; trusted origin, rate-limited | Sign in and create a session. |
| `GET` | `/api/admin/session` | Public; session cookie optional | Check current session. |
| `DELETE` | `/api/admin/session` | Public; trusted origin | Sign out and clear the session. |
| `POST` | `/api/admin/password-reset/request` | Public; trusted origin, rate-limited | Request an email password-reset link. |
| `POST` | `/api/admin/password-reset/complete` | Public; trusted origin, rate-limited | Complete a one-time password reset. |
| `POST` | `/api/admin/recovery-key/reset` | Public; trusted origin, rate-limited | Reset password using the emergency recovery key. |
| `GET` | `/api/admin/account` | Administrator session | Read administrator account details. |
| `POST` | `/api/admin/account/recovery-key/view` | Administrator session; trusted origin, rate-limited | Re-authenticate and view the recovery key. |
| `POST` | `/api/admin/account/recovery-key/rotate` | Administrator session; trusted origin | Rotate the recovery key. |
| `PATCH` | `/api/admin/account/email` | Administrator session; trusted origin | Change administrator email. |
| `POST` | `/api/admin/account/password` | Administrator session; trusted origin | Change administrator password. |
| `GET` | `/api/admin/stats` | Administrator session | Legacy dashboard product/photo counts. |
| `GET` | `/api/admin/dashboard/overview` | Administrator session | Consolidated dashboard metrics. |
| `GET` | `/api/admin/dashboard/recent-activity` | Administrator session | Paginated activity feed. |
| `GET` | `/api/admin/reports/orders` | Administrator session | Order report. |
| `GET` | `/api/admin/reports/enquiries` | Administrator session | Enquiry report. |
| `GET` | `/api/admin/reports/products` | Administrator session | Product catalogue report. |
| `GET` | `/api/admin/reports/revenue` | Administrator session | Order-value summary; confirmed revenue is unavailable. |
| `GET` | `/api/admin/reports/notifications` | Administrator session | Notification outbox report. |
| `GET` | `/api/admin/categories` | Administrator session | List categories. |
| `POST` | `/api/admin/categories` | Administrator session; trusted origin, rate-limited | Create a category. |
| `PATCH` | `/api/admin/categories/:id` | Administrator session; trusted origin, rate-limited | Update category label/group. |
| `DELETE` | `/api/admin/categories/:id` | Administrator session; trusted origin, rate-limited | Delete an unused category. |
| `GET` | `/api/admin/services` | Administrator session | List active and inactive services. |
| `POST` | `/api/admin/services` | Administrator session; trusted origin, rate-limited | Create a service. |
| `PATCH` | `/api/admin/services/:id` | Administrator session; trusted origin, rate-limited | Update a service. |
| `DELETE` | `/api/admin/services/:id` | Administrator session; trusted origin, rate-limited | Delete a service. |
| `GET` | `/api/admin/orders` | Administrator session | Paginated, filtered order list. |
| `GET` | `/api/admin/orders/:id` | Administrator session | Read order and item snapshots. |
| `POST` | `/api/admin/orders` | Administrator session; trusted origin, rate-limited | Create an order. |
| `PATCH` | `/api/admin/orders/:id` | Administrator session; trusted origin, rate-limited | Update customer/delivery/order-cost details. |
| `POST` | `/api/admin/enquiries/:id/convert-to-order` | Administrator session; trusted origin, rate-limited | Convert an enquiry into an order. |
| `PATCH` | `/api/admin/orders/:id/status` | Administrator session; trusted origin, rate-limited | Change order status. |
| `GET` | `/api/admin/orders/:id/history`; `/api/admin/orders/:id/status-history` | Administrator session | Read order status history (alias paths). |
| `POST` | `/api/admin/orders/:id/tracking-token` | Administrator session; trusted origin, rate-limited | Issue a customer tracking token. |
| `POST` | `/api/admin/orders/:id/notes` | Administrator session; trusted origin, rate-limited | Add a private order note. |
| `GET` | `/api/admin/orders/:id/notes` | Administrator session | Read private order notes. |
| `GET` | `/api/admin/inquiries` | Administrator session | Paginated, filtered inquiry list. |
| `GET` | `/api/admin/inquiries/:id` | Administrator session | Read one inquiry. |
| `PATCH` | `/api/admin/inquiries/:id/status` | Administrator session; trusted origin, rate-limited | Change inquiry status. |
| `GET` | `/api/admin/inquiries/:id/history` | Administrator session | Read inquiry status history. |
| `POST` | `/api/admin/inquiries/:id/notes` | Administrator session; trusted origin, rate-limited | Add a private inquiry note. |
| `GET` | `/api/admin/inquiries/:id/notes` | Administrator session | Read private inquiry notes. |
| `GET` | `/api/admin/products` | Administrator session | List products, optionally filtered. |
| `GET` | `/api/admin/products/:id/images` | Administrator session | Read product image metadata. |
| `GET` | `/api/admin/image-cleanup` | Administrator session | Read queued image cleanup status. |
| `POST` | `/api/admin/image-cleanup/retry` | Administrator session; trusted origin, rate-limited | Retry eligible image cleanup. |
| `POST` | `/api/admin/products` | Administrator session; trusted origin | Create a product. |
| `PATCH` | `/api/admin/products/:id` | Administrator session; trusted origin | Update product details/availability. |
| `DELETE` | `/api/admin/products/:id` | Administrator session; trusted origin | Delete a product and queue image cleanup. |
| `POST` | `/api/admin/products/:id/images` | Administrator session; trusted origin, rate-limited | Upload and attach product images. |
| `DELETE` | `/api/admin/products/:id/images` | Administrator session; trusted origin, rate-limited | Remove a product image. |
| `GET` | `/api/admin/audit-logs` | Administrator session | Read recent audit events. |
| `GET` | `/api/admin/notifications/stats` | Administrator session | Read notification delivery counts. |
| `GET` | `/api/admin/notifications` | Administrator session | Paginated, filtered notification outbox records. |
| `GET` | `/api/admin/notifications/:id` | Administrator session | Read sanitized notification metadata. |
| `POST` | `/api/admin/notifications/:id/retry` | Administrator session; trusted origin, rate-limited | Request a bounded manual notification retry. |

The `/api` fallback returns `404 {"error":"Endpoint not found"}` for unknown API paths. There is no catch-all API route that implements additional business endpoints.

## Health

### `GET /api/health` (and implicit `HEAD`)

No authentication or request body. The route pings PostgreSQL and returns `200 {"status":"healthy"}` or `503 {"status":"unavailable"}`. Express also handles `HEAD` through the GET handler. Both methods are exempt from the production HTTPS redirect/rejection.

## Public catalogue and inquiries

Each public route below is available at both the `/api/public` path and its `/api` alias, as listed in the route inventory. These routes do not require an administrator session.

### `GET /api/public/products` and `GET /api/products`

- **Query:** optional `category` (first 80 characters) and `q` (first 100 characters). `category=all` means no category filter. Search matches product name, category label, description, or product group; matching is case-insensitive.
- **Success:** `200` with an array of product objects; an empty catalogue is `[]`.

```json
[
  {
    "id": "portable-pa-system",
    "name": "Portable PA System",
    "categoryId": "audio",
    "categoryLabel": "Audio",
    "group": "Sound",
    "description": "Portable sound system.",
    "specifications": [{ "label": "Power", "value": "500 W" }],
    "images": [],
    "availability": "in_stock",
    "createdAt": "2026-12-08T11:00:00.000Z",
    "updatedAt": "2026-12-08T11:00:00.000Z"
  }
]
```

`503` means the catalogue could not be read.

### `GET /api/public/products/:id` and `GET /api/products/:id`

`id` is the product's textual ID; no UUID format is required. Returns the same product fields as the list endpoint with `200`, `{"error":"Product not found."}` with `404`, or a generic catalogue availability error with `503`.

### `GET /api/public/categories` and `GET /api/categories`

No query or body. Returns an array ordered by `sortOrder`, then ID. Each object has `id`, `label`, `group`, and `sortOrder`. An empty result is `[]`; database failure returns `503`.

### `POST /api/public/contact-inquiries` and `POST /api/contact-inquiries`

- **Authentication:** None; a trusted Origin is required in production. Uses database-backed per-IP rate limiting.
- **Body:** JSON fields `name`, `email`, `subject`, and `message`, all required strings. Values are trimmed. Name is 1–120 characters; email must match the implemented basic email format and be at most 254 characters; subject is 1–160 characters; message is 1–10,000 characters.
- **Success:** `201 {"success":true,"message":"Thank you. Your inquiry was received and queued for notification."}`.
- **Errors:** `400` invalid input; `403` untrusted/missing production origin; `429` rate limit; `503` database/rate-limit or outbox write unavailable.

The inquiry and its notification outbox events are committed together. `201` confirms queue persistence, not provider acceptance or inbox delivery. New inquiries have status `new`. Public responses do not expose lifecycle status, status history, or administrator notes. The production per-IP limit defaults to 5 submissions per 15 minutes; the development/test policy uses a higher floor of 20.

## Administrator setup and sessions

All administrator-protected endpoints use the `daspar_session` cookie; there is no bearer-token alternative. The cookie is HttpOnly, path `/`, SameSite `lax` by default, Secure in production (or when `COOKIE_SECURE=true`), and expires according to `SESSION_TTL_HOURS` (12 hours by default; allowed 1–168). Administrator endpoints send `Cache-Control: no-store, private`. No separate CSRF token is implemented; mutation handlers use the trusted-origin check described above.

#### `GET /api/admin/setup/status`

No authentication or request body. Returns `200 {"setupComplete":true|false}`; the setup authorization token is never returned. Database failure returns `503`.

#### `POST /api/admin/setup`

- **Authentication:** Public route, but requires trusted Origin, a valid temporary setup token, and the database's one-time setup lock to be open. Limited to 3 attempts per IP per hour.
- **Body:** `setupAuthorizationToken`, `email`, `password`, `confirmPassword`. Email must be valid; password is 12–128 characters and must equal `confirmPassword`.
- **Setup token:** Sent only in JSON. It must match the private `ADMIN_SETUP_TOKEN` (32 random bytes, base64url representation) and an unexpired `ADMIN_SETUP_TOKEN_EXPIRES_AT` no more than 14 days ahead. The database permanently locks setup after creation.
- **Success:** `201`:

```json
{
  "setupComplete": true,
  "user": { "email": "owner@example.test", "role": "owner" },
  "message": "Administrator account created. You can view and save the emergency recovery key in Account Settings after signing in."
}
```

- **Errors:** `400` invalid email/password; `403` invalid/expired authorization or untrusted origin; `409` setup already complete; `429` setup limit; `503` setup/database unavailable.

No public registration endpoint exists. The setup response does not return the emergency recovery key.

#### `POST /api/admin/session`

- **Authentication:** Public; trusted Origin required. JSON body: `{"email":"owner@example.test","password":"..."}`. Email must be valid and at most 254 characters; password must be a string no longer than 128 characters. Sign-in does not apply the new-password minimum.
- **Success:** `200 {"authenticated":true,"user":{"email":"owner@example.test","role":"owner"}}`; sets the `daspar_session` cookie.
- **Errors:** `401 {"error":"Invalid email address or password."}` for invalid email/password (same response for either); `403` untrusted origin; `429` throttled; `503` sign-in/database unavailable.
- **Rate limit:** Defaults to 5 attempts per email and 10 per IP per 15-minute window. `LOGIN_MAX_ATTEMPTS` and `LOGIN_WINDOW_SECONDS` configure those limits.

#### `GET /api/admin/session`

Authentication is optional. With no valid cookie returns `200 {"authenticated":false}`. A valid cookie returns `200 {"authenticated":true,"user":{"email":"owner@example.test","role":"owner"}}`. Invalid/expired cookies are cleared and return the unauthenticated shape. Session-store failure returns `503`.

#### `DELETE /api/admin/session`

Trusted Origin required; no valid session is required to clear the cookie. Deletes the presented session when present, clears the cookie, and returns `200 {"success":true,"message":"Signed out."}`. On database failure the cookie is still cleared and the endpoint returns `503`.

## Password and recovery

Recovery and account-management requests use JSON. Password-reset/recovery routes require trusted Origin and use database-backed limits (defaults: 5 requests per IP and 3 per email per 15 minutes). Passwords are never returned.

#### `POST /api/admin/password-reset/request`

Body: `{"email":"owner@example.test"}`. Requires `RESEND_API_KEY`, `EMAIL_FROM`, and `PUBLIC_ORIGIN`. When configured, returns `202`:

```json
{
  "message": "If that address belongs to the administrator and the email provider accepts the request, reset instructions may be delivered. Inbox delivery is not confirmed. The password changes only after the one-time link is used."
}
```

The response is generic whether or not that address belongs to the administrator; it does not prove inbox delivery. Invalid email returns `400`. If recovery is unconfigured, provider acceptance fails, or persistence fails, returns `503` and states that no password was changed.

#### `POST /api/admin/password-reset/complete`

Body: `{"token":"one-time-reset-token","password":"...","confirmPassword":"..."}`. Token must be 32–256 characters and unused/unexpired; password must be 12–128 characters and match the confirmation. Success is `200 {"success":true,"message":"Password updated. Sign in with your new password."}` and revokes existing sessions. Invalid input/token returns `400`; origin failure `403`; rate limit `429`; service failure `503`.

#### `POST /api/admin/recovery-key/reset`

Body: `email`, `recoveryKey`, `password`, `confirmPassword`. On success, returns `200`:

```json
{
  "success": true,
  "recoveryKey": "DASPAR-0000-0000-0000-0000-0000-0000-0000-0000-0000-0000",
  "message": "Password changed and all previous sessions signed out. Save your replacement recovery key now; you can also view it after signing in."
}
```

The example key is illustrative only. The operation changes the password, rotates the key, and revokes all sessions. Invalid values return `400`; unverifiable email/key returns `401`; origin/rate-limit failures return `403`/`429`; database failure returns `503`. Treat the returned key as a secret and save it securely.

#### `GET /api/admin/account`

Requires an administrator session. Returns `200 {"email":"owner@example.test","role":"owner","recoveryKey":null}`. A deleted administrator account returns `401`; database failure returns `503`. The key is deliberately not included.

#### `POST /api/admin/account/recovery-key/view`

Requires administrator session, trusted Origin, and `{"currentPassword":"..."}` (maximum 128 characters). Correct password returns `200 {"recoveryKey":"DASPAR-...","message":"Password verified. Keep this recovery key private."}`. Missing/invalid body returns `400`, incorrect password `401`, rate limit `429`, and key/database failure `503`.

#### `POST /api/admin/account/recovery-key/rotate`

Requires administrator session, trusted Origin, and `{"currentPassword":"..."}` (maximum 128 characters). Returns the replacement key once as `{"recoveryKey":"DASPAR-...","message":"..."}`; the previous key is invalidated. Invalid body returns `400`, incorrect password `401`, untrusted origin `403`, and database failure `503`.

#### `PATCH /api/admin/account/email`

Requires administrator session and trusted Origin. JSON body: `{"email":"new@example.test","currentPassword":"..."}`. Success returns `200 {"success":true,"message":"Email updated. Sign in again using the new address."}` and clears/revokes sessions. Invalid body returns `400`, incorrect password `401`, duplicate email `409`, untrusted origin `403`, and database failure `503`.

#### `POST /api/admin/account/password`

Requires administrator session and trusted Origin. Body: `currentPassword`, `password`, `confirmPassword`; the new password must be 12–128 characters and match. Returns `200 {"success":true,"message":"Password updated. Sign in again with the new password."}` and revokes sessions. Invalid input returns `400`, wrong current password `401`, untrusted origin `403`, and database failure `503`.

## Category management

All routes require an administrator session; mutations additionally require trusted Origin and are limited to 20 changes per administrator per 15 minutes.

### `GET /api/admin/categories`

Returns all categories as an array ordered by `sortOrder`, then ID. Each item is `{id,label,group,sortOrder}`. No query/body. Returns `503` if the database is unavailable.

### `POST /api/admin/categories`

Requires trusted Origin. Body: `{"label":"Audio","categoryGroup":"Sound"}`. Only these two keys are accepted; trimmed label must be 1–120 characters and trimmed category group 1–80. ID is generated from label, with a suffix for collisions; sort order is assigned by the server.

Success is `201` with the category object. Invalid/unknown fields return `400`; untrusted origin `403`; duplicate label or ID/sort conflict `409`; rate limit `429`; database failure `503`.

### `PATCH /api/admin/categories/:id`

Requires trusted Origin. `id` is the stable category ID (maximum 80 characters). Body must contain `label`, `categoryGroup`, or both; each field has the create constraints. Unknown/empty fields return `400`. Returns the updated category with `200`; an unknown ID returns `404`; duplicate label or persistence conflict `409`; origin/rate/database failures return `403`/`429`/`503`. The category ID is not changed; denormalized category values on existing products are synchronized.

### `DELETE /api/admin/categories/:id`

Requires trusted Origin; `id` maximum 80 characters. No body. Successful deletion returns `200 {"success":true,"deletedId":"audio"}`. Unknown ID returns `404`; a category referenced by products returns `409` with `productCount` and category information; origin/rate/database failures return `403`/`429`/`503`.

## Product and image management

Product IDs are generated textual slugs, not UUIDs. Product responses contain `id`, `name`, `categoryId`, `categoryLabel`, `group`, `description`, `specifications`, `images`, `availability`, `createdAt`, and `updatedAt`. Product validation allows names up to 120 characters, category IDs up to 80, descriptions up to 10,000, up to 50 specifications (`label` up to 120, `value` up to 500), and availability `in_stock`, `out_of_stock`, or `pending`.

**Implementation limitation:** Order creation currently validates each `items[].productId` as a UUID, while this API creates product IDs as textual slugs. Consequently, IDs generated by `POST /api/admin/products` do not satisfy the order request validator. This mismatch is documented rather than changed in this documentation-only task; see [implementation inconsistencies](#implementation-inconsistencies).

### `GET /api/admin/stats`

Requires administrator session. No query/body. Returns `200 {"totalProducts":30,"inStock":24,"totalPhotos":42}`; `totalPhotos` counts distinct image URL strings across products. Database failure returns `503`. This older endpoint is a product/photo snapshot, not the consolidated dashboard.

### `GET /api/admin/products`

Requires administrator session. Optional `category` and `q` query values are truncated to 80 and 100 characters and use the same filtering semantics as public product listing. Returns a product array; database failure returns `503`.

### `POST /api/admin/products`

Requires administrator session and trusted Origin. Body requires `name` and `categoryId`; optional `description`, `specifications`, and `availability` follow the constraints above. `specifications` defaults to `[]`; availability defaults to `in_stock`. Unknown properties are not rejected, but supplied `images` are removed and ignored: use the image upload route instead. Product ID is generated from name and disambiguated on collisions.

Success returns `201` and the created product in the same object shape as the catalogue example above. Validation, unknown category, or creation failures return `400`; trusted-origin failure returns `403`.

### `PATCH /api/admin/products/:id`

Requires administrator session and trusted Origin. Body must contain at least one of `name`, `categoryId`, `description`, `specifications`, or `availability`; all other keys (including `images`) are rejected. Values use create constraints; fields omitted remain unchanged. Returns the updated product in the same shape as the catalogue example with `200`, `400` on validation or update failure, `404` if missing, or `403` for untrusted origin.

### `DELETE /api/admin/products/:id`

Requires administrator session and trusted Origin; no request body. Deletes the product and queues unreferenced Cloudinary assets for cleanup. Success: `200 {"success":true,"deletedId":"portable-pa-system","name":"Portable PA System","imageCleanupPending":false}`. Returns `404` if missing, `403` for untrusted origin, or `503` if the operation could not be completed.

### `GET /api/admin/products/:id/images`

Requires administrator session. Returns an array ordered like the product's image list. Each item includes `assetUrl`, `provider`, `providerPublicId`, and `primary`; legacy images may have `provider:"legacy"` and `providerPublicId:null`. Returns `404` for an unknown product and `503` on database failure.

### `POST /api/admin/products/:id/images`

Requires administrator session and trusted Origin. `multipart/form-data` file field is `photos`; 1–10 JPEG, PNG, WebP, or AVIF files, maximum 10 MiB each. Query parameter `replace=true` replaces the image list; any other value appends. Requires valid `CLOUDINARY_URL`; file content is checked after upload staging.

Success: `200 {"success":true,"product":{...},"uploadedImages":["https://..."],"cleanupPending":false}`. Invalid/missing files return `400`; untrusted origin `403`; missing product `404`; upload-rate limit `429`; missing provider configuration, safe cleanup tracking, or provider/database failure returns `503`. The per-admin limit is 12 requests and per-IP limit 20 requests per 15 minutes.

### `DELETE /api/admin/products/:id/images`

Requires administrator session and trusted Origin. JSON body `{"assetUrl":"https://..."}`; URL must be a non-empty string no longer than 2,048 characters. Returns `200 {"success":true,"product":{...},"cleanupPending":false}`. Invalid URL `400`, missing product/image `404`, untrusted origin `403`, rate limit `429`, provider/database failure `503`.

### `GET /api/admin/image-cleanup`

Requires administrator session. Returns cleanup status including `configured`, `count`, `queuedCount`, `expiredReservations`, `pending`, `eligibleCount`, `activeReservations`, `nextEligibleAt`, `uncertainUploads`, and `oldestUncertainUploadAt`. `pending` contains queued cleanup records; no credentials are returned. Database failure returns `503`.

### `POST /api/admin/image-cleanup/retry`

Requires administrator session and trusted Origin; no request body. Runs eligible cleanup work immediately, bypassing backoff. Returns `200` with `success`, cleanup counters and a status message; when another worker owns the lock, returns `success:true, skipped:true`. Provider absence or cleanup failure returns `503`; rate limit is 10 requests per administrator per 15 minutes. Uncertain/provider-failed work remains queued rather than being reported as successfully removed.

## Audit log

### `GET /api/admin/audit-logs`

Requires administrator session. No query parameters are read; returns up to the latest 200 records, newest first, as an array containing `id`, `adminEmail`, `action`, `productId`, `details`, and ISO-8601 `timestamp`. Some fields can be null for actions that do not concern products. This endpoint is not paginated. Audit records can contain administrator emails and operational details, so this endpoint is protected; failure returns `503`.

## Enquiry lifecycle management

Enquiries use these lifecycle statuses:

- `new`
- `in_progress`
- `resolved`
- `closed`

Existing enquiries are backfilled to `new`. Public submission also creates enquiries with status `new`. Status changes are append-only. Internal notes are private administrator information and are never mounted through public routes.

### `GET /api/admin/inquiries`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Query parameters:**
  - `page`: integer, 1–10000; default `1`.
  - `pageSize` or legacy `limit`: integer, 1–200; default `100`.
  - `status`: optional `new`, `in_progress`, `resolved`, or `closed`.
  - `search`: optional name/email/subject search; maximum 100 characters.
- **Sorting:** newest `createdAt` first.
- **Success:** `200 OK` with an array for backward compatibility.

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000010",
    "name": "Synthetic Visitor",
    "email": "visitor@example.test",
    "subject": "PA system inquiry",
    "message": "Please provide availability and delivery information.",
    "status": "new",
    "createdAt": "2026-12-08T09:00:00.000Z",
    "updatedAt": "2026-12-08T09:00:00.000Z"
  }
]
```

Pagination metadata is returned in `X-Total-Count`, `X-Page`, `X-Page-Size`, and `X-Total-Pages` response headers.

- `400`: Invalid status, page or page size.
- `401`: Missing or expired administrator session.
- `503`: Database unavailable.

### `GET /api/admin/inquiries/:id`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Path parameter:** `id`, a valid UUID.
- **Success:** `200 OK`

```json
{
  "id": "00000000-0000-4000-8000-000000000010",
  "name": "Synthetic Visitor",
  "email": "visitor@example.test",
  "subject": "PA system inquiry",
  "message": "Please provide availability and delivery information.",
  "status": "in_progress",
  "createdAt": "2026-12-08T09:00:00.000Z",
  "updatedAt": "2026-12-08T10:00:00.000Z"
}
```

- `400`: Invalid enquiry UUID.
- `401`: Missing or expired administrator session.
- `404`: Enquiry not found.
- `503`: Database unavailable.

### `PATCH /api/admin/inquiries/:id/status`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Trusted origin:** Required.
- **Mutation limiter:** `enquiryMutationLimiter`.
- **Path parameter:** `id`, a valid UUID.
- **Request body:**

```json
{
  "status": "in_progress",
  "reason": "Customer contacted for further clarification"
}
```

Field constraints:

- `status`: required and must be `new`, `in_progress`, `resolved`, or `closed`.
- `reason`: optional string; maximum 2000 characters.

The update and status-history insert execute in one transaction. Setting the same status does not create duplicate history and returns `unchanged:true`.

Supported lifecycle progression:

- `new` may move to `in_progress`, `resolved`, or `closed`.
- `in_progress` may move to `resolved` or `closed`.
- `resolved` may move to `in_progress` or `closed`.
- `closed` may move to `in_progress` or `resolved`, but not back to `new`.

- `200`: Returns previous/current status or an unchanged result.
- `400`: Invalid UUID or body/status/reason.
- `401`: Missing or expired administrator session.
- `403`: Untrusted origin.
- `404`: Enquiry not found.
- `409`: Invalid status transition.
- `429`: Mutation rate limit reached.
- `503`: Transaction or database unavailable.

The `UPDATE_INQUIRY_STATUS` audit entry records the administrator and previous/current status details.

### `GET /api/admin/inquiries/:id/history`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Path parameter:** `id`, a valid UUID.
- **Success:** `200 OK`

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000020",
    "previousStatus": "new",
    "newStatus": "in_progress",
    "adminId": "00000000-0000-4000-8000-000000000001",
    "adminEmail": "owner@example.test",
    "reason": "Customer contacted for further clarification",
    "changedAt": "2026-12-08T10:00:00.000Z"
  }
]
```

History is chronological and append-only.

- `400`: Invalid UUID.
- `401`: Missing or expired administrator session.
- `404`: Enquiry not found.
- `503`: Database unavailable.

### `POST /api/admin/inquiries/:id/notes`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Trusted origin:** Required.
- **Mutation limiter:** `enquiryMutationLimiter`.
- **Path parameter:** `id`, a valid UUID.
- **Request body:**

```json
{
  "note": "Customer requested additional product information."
}
```

Field constraints:

- `note`: string, 1–10000 characters, required.
- Unknown fields are rejected.

- `201`: Returns the created private note.
- `400`: Invalid UUID or note.
- `401`: Missing or expired administrator session.
- `403`: Untrusted origin.
- `404`: Enquiry not found.
- `429`: Mutation rate limit reached.
- `503`: Database unavailable.

Example success response:

```json
{
  "id": "00000000-0000-4000-8000-000000000030",
  "enquiryId": "00000000-0000-4000-8000-000000000010",
  "adminId": "00000000-0000-4000-8000-000000000001",
  "adminEmail": "owner@example.test",
  "note": "Customer requested additional product information.",
  "createdAt": "2026-12-08T10:30:00.000Z"
}
```

The `ADD_INQUIRY_NOTE` audit entry records the administrator and enquiry ID.

### `GET /api/admin/inquiries/:id/notes`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Path parameter:** `id`, a valid UUID.
- **Success:** `200 OK` with chronological private notes.

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000030",
    "enquiryId": "00000000-0000-4000-8000-000000000010",
    "adminId": "00000000-0000-4000-8000-000000000001",
    "adminEmail": "owner@example.test",
    "note": "Customer requested additional product information.",
    "createdAt": "2026-12-08T10:30:00.000Z"
  }
]
```

- `400`: Invalid UUID.
- `401`: Missing or expired administrator session.
- `404`: Enquiry not found.
- `503`: Database unavailable.

Notes and history have no public endpoints and are not included in public inquiry submission responses.

## Order management

Order administration endpoints require an authenticated administrator session. Mutating administrator endpoints require a trusted origin and are rate-limited. The customer tracking endpoint is public but requires an unguessable tracking token. Order notes remain administrator-only.

### Status lifecycle

Valid statuses:

- `draft`
- `confirmed`
- `preparing`
- `ready`
- `out_for_delivery`
- `delivered`
- `cancelled`

Allowed ordinary transitions:

| From | Allowed next statuses |
|---|---|
| `draft` | `confirmed`, `cancelled` |
| `confirmed` | `preparing`, `cancelled` |
| `preparing` | `ready`, `cancelled` |
| `ready` | `out_for_delivery`, `delivered`, `cancelled` |
| `out_for_delivery` | `delivered` |
| `delivered` | None |
| `cancelled` | None |

The same status produces no history entry. Cancellation requires a non-empty reason. Cancelled and delivered orders are terminal and cannot be reopened through ordinary status updates. Updates lock the order row and write the status plus append-only history in one transaction, so concurrent requests serialize against the latest state.

### `GET /api/admin/orders`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Query parameters:**
  - `page`: integer, 1–10000; default `1`.
  - `pageSize` or legacy `limit`: integer, 1–200; default `100`.
  - `status`: optional order status.
  - `search`: order number, customer name, email or phone; maximum 100 characters.
  - `createdFrom`: optional date/time string accepted by JavaScript `Date.parse`, up to 40 characters.
  - `createdTo`: optional date/time string accepted by JavaScript `Date.parse`, up to 40 characters.
- **Sorting:** newest `createdAt` first.
- **Success:** `200 OK` with an order array. Each list item uses the order and item fields shown in the `GET /api/admin/orders/:id` example below.

Pagination metadata is returned in `X-Total-Count`, `X-Page`, `X-Page-Size`, and `X-Total-Pages`.

Possible responses:

- `400`: Invalid query parameters.
- `401`: Administrator authentication required.
- `503`: Database unavailable.

### `GET /api/admin/orders/:id`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Path parameter:** `id`, UUID.
- **Success:** `200 OK`

```json
{
  "id": "00000000-0000-4000-8000-000000000040",
  "orderNumber": "DASPAR-20261208-ABC123",
  "customerName": "Customer Name",
  "customerEmail": "customer@example.com",
  "customerPhone": "+254700000000",
  "sourceInquiryId": null,
  "status": "draft",
  "currency": "KES",
  "subtotalAmount": "30000.00",
  "additionalCostAmount": "500.00",
  "totalAmount": "30500.00",
  "deliveryLocation": "Nairobi",
  "deliveryAddress": "Customer delivery address",
  "deliveryNotes": "",
  "createdAt": "2026-12-08T11:00:00.000Z",
  "updatedAt": "2026-12-08T11:00:00.000Z",
  "sourceInquiry": null,
  "items": [
    {
      "id": "00000000-0000-4000-8000-000000000060",
      "productId": "existing-product-id",
      "productName": "PA Speaker",
      "categoryName": "Speakers & Sound Systems",
      "description": "Historical product description",
      "specifications": [{ "label": "Type", "value": "PA" }],
      "quantity": 2,
      "unitPrice": "15000.00",
      "lineTotal": "30000.00",
      "createdAt": "2026-12-08T11:00:00.000Z"
    }
  ]
}
```

Possible responses:

- `400`: Invalid order UUID.
- `401`: Administrator authentication required.
- `404`: Order not found.
- `503`: Database unavailable.

### `POST /api/admin/orders`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Trusted origin:** Required.
- **Request body:**

```json
{
  "customer": {
    "name": "Customer Name",
    "email": "customer@example.com",
    "phone": "+254700000000"
  },
  "items": [
    {
      "productId": "00000000-0000-4000-8000-000000000030",
      "quantity": 2,
      "unitPrice": "15000"
    }
  ],
  "delivery": {
    "location": "Nairobi",
    "address": "Customer delivery address",
    "notes": ""
  },
  "additionalCostAmount": "500",
  "currency": "KES"
}
```

Validation:

- Customer name: 1–120 characters.
- Customer email: optional, valid email, maximum 254 characters.
- Customer phone: 1–30 characters.
- 1–100 order items.
- Product IDs: valid UUIDs.
- **Known mismatch:** product creation above generates slug IDs, not UUIDs, so newly generated product IDs fail this order-item validator. Existing UUID product records, if any, are the only IDs compatible with this validation as written.
- Quantity: integer 1–9999.
- Unit price and additional cost: non-negative numeric strings or numbers with at most two decimal places.
- Currency: three-letter uppercase code.
- Delivery location: maximum 255 characters.
- Delivery address: maximum 500 characters.
- Delivery notes: maximum 5000 characters.

The server loads product name/category/description/specifications at creation time and stores them as immutable snapshots. It calculates:

```text
subtotal = sum(quantity * unitPrice)
total = subtotal + additionalCostAmount
```

All financial values are stored as `NUMERIC(12,2)`. Client-submitted subtotals and totals are ignored/rejected.

- `201`: Returns the created order, including items, in the same shape as `GET /api/admin/orders/:id`.
- `400`: Invalid customer, item, product, currency or monetary information.
- `401`: Administrator authentication required.
- `403`: Untrusted origin.
- `409`: Order reference conflict.
- `429`: Mutation rate limit reached.
- `503`: Transaction or database unavailable.

### `PATCH /api/admin/orders/:id`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Trusted origin:** Required.
- **Path parameter:** `id`, UUID.
- **Supported fields:**

```json
{
  "customer": {
    "name": "Updated Customer",
    "email": "updated@example.com",
    "phone": "+254700000001"
  },
  "delivery": {
    "location": "Kiambu",
    "address": "Updated address",
    "notes": "Call before delivery"
  },
  "additionalCostAmount": "750",
  "currency": "KES"
}
```

Flat fields `customerName`, `customerEmail`, `customerPhone`, `deliveryLocation`, `deliveryAddress`, `deliveryNotes`, `currency`, and `additionalCostAmount` are also accepted when submitted in a flat shape.

Product snapshots and order items cannot be changed by this endpoint. Status changes require `PATCH /api/admin/orders/:id/status`.

- `200`: Returns the updated order in the same shape as `GET /api/admin/orders/:id`.
- `400`: Invalid fields or values.
- `401`: Administrator authentication required.
- `403`: Untrusted origin.
- `404`: Order not found.
- `429`: Mutation rate limit reached.
- `503`: Database unavailable.

### `POST /api/admin/enquiries/:id/convert-to-order`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Trusted origin:** Required.
- **Path parameter:** `id`, valid enquiry UUID.
- **Request body:** Uses the same customer, items, delivery, additional cost, and currency structure as manual order creation.

The operation:

1. Verifies that the enquiry exists.
2. Rejects duplicate conversion by another order referencing the enquiry.
3. Captures product snapshots and calculates financial totals.
4. Creates the order with `source_inquiry_id`.
5. When appropriate, moves `new` or `in_progress` enquiries to `resolved` and records enquiry status history.
6. Creates initial draft order history.
7. Records the operation in the audit log.

All database writes run transactionally.

- `201`: Returns the created order in the same shape as `GET /api/admin/orders/:id`.
- `400`: Invalid input or unknown product.
- `401`: Administrator authentication required.
- `403`: Untrusted origin.
- `404`: Enquiry not found.
- `409`: Enquiry already converted.
- `429`: Mutation rate limit reached.
- `503`: Transaction or database unavailable.

Conversion is explicit and is never performed by public enquiry submission.

### `PATCH /api/admin/orders/:id/status`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Trusted origin:** Required.
- **Path parameter:** `id`, order UUID.
- **Request body:**

```json
{
  "status": "preparing",
  "reason": "Production has started."
}
```

- `status` must be a valid lifecycle status and the transition must be allowed by the table above. `reason` is optional and limited to 2,000 characters, but required and non-empty for `cancelled`.
- `200` response:

```json
{
  "success": true,
  "unchanged": false,
  "id": "00000000-0000-4000-8000-000000000040",
  "previousStatus": "confirmed",
  "status": "preparing",
  "order": {
    "id": "00000000-0000-4000-8000-000000000040",
    "orderNumber": "DASPAR-20261208-ABC123",
    "customerName": "Customer Name",
    "customerEmail": "customer@example.com",
    "customerPhone": "+254700000000",
    "sourceInquiryId": null,
    "status": "preparing",
    "currency": "KES",
    "subtotalAmount": "30000.00",
    "additionalCostAmount": "500.00",
    "totalAmount": "30500.00",
    "deliveryLocation": "Nairobi",
    "deliveryAddress": "Customer delivery address",
    "deliveryNotes": "",
    "sourceInquiry": null,
    "items": [
      {
        "id": "00000000-0000-4000-8000-000000000060",
        "productId": "00000000-0000-4000-8000-000000000030",
        "productName": "Portable PA system",
        "categoryName": "Audio",
        "description": "Portable sound system",
        "specifications": [],
        "quantity": 2,
        "unitPrice": "15000.00",
        "lineTotal": "30000.00",
        "createdAt": "2026-12-08T11:00:00.000Z"
      }
    ],
    "createdAt": "2026-12-08T11:00:00.000Z",
    "updatedAt": "2026-12-08T12:00:00.000Z"
  }
}
```

An identical status request returns `200` with `unchanged:true` and creates no history or audit event.

- `400`: Invalid UUID, status, transition, reason, or missing cancellation reason.
- `401`: Administrator authentication required.
- `403`: Untrusted origin.
- `404`: Order not found.
- `429`: Mutation rate limit reached.
- `503`: Transaction or database unavailable.

The order and `order_status_history` are affected transactionally. Successful changes are also written to `audit_logs` with administrator identity, previous/new status, and supplied reason. The audit event is written after the order transaction using the existing best-effort audit mechanism.

### `GET /api/admin/orders/:id/status-history`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Path parameter:** `id`, order UUID.
- Returns the complete append-only status history in chronological order, including administrator identity where available. No pagination is applied.

The existing `GET /api/admin/orders/:id/history` URL remains available as a backward-compatible alias.

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000070",
    "fromStatus": null,
    "toStatus": "draft",
    "adminId": "00000000-0000-4000-8000-000000000001",
    "adminEmail": "owner@example.test",
    "reason": "Order created",
    "changedAt": "2026-12-08T11:00:00.000Z"
  },
  {
    "id": "00000000-0000-4000-8000-000000000071",
    "fromStatus": "draft",
    "toStatus": "confirmed",
    "adminId": "00000000-0000-4000-8000-000000000001",
    "adminEmail": "owner@example.test",
    "reason": "Customer confirmed",
    "changedAt": "2026-12-08T11:30:00.000Z"
  }
]
```

- `200`: Returns the history array (empty if no history rows exist).
- `400`: Invalid order UUID.
- `401`: Administrator authentication required.
- `404`: Order not found.
- `503`: Database unavailable.

Reads `orders`, `order_status_history`, and administrator email from `admins`.

### `POST /api/admin/orders/:id/tracking-token`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Trusted origin:** Required.
- **Path parameter:** `id`, order UUID.
- **Request body:** None.
- `201` returns a newly generated token once:

```json
{
  "trackingToken": "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  "expiresAt": "2027-03-08T12:00:00.000Z"
}
```

An administrator shares the token with the customer. Issuing another token rotates access and invalidates the previous token. Tokens expire 90 days after issuance. Only a SHA-256 hash and expiration timestamp are stored in `orders`; the token is not included in audit logs. The response is marked `Cache-Control: no-store` and `Referrer-Policy: no-referrer`.

- `201`: Token issued.
- `400`: Invalid order UUID.
- `401`: Administrator authentication required.
- `403`: Untrusted origin.
- `404`: Order not found.
- `429`: Mutation rate limit reached.
- `503`: Database unavailable.

Affected entities: `orders` and `audit_logs`.

### `GET /api/public/orders/track/:trackingToken`

The public router also serves this as `GET /api/orders/track/:trackingToken`.

- **Access:** Public; no administrator session required.
- **Path parameter:** The opaque 43-character base64url token issued by the administrator endpoint.
- Returns only the order reference, lifecycle status/timestamps, item names/categories/quantities, and status changes/timestamps:

```json
{
  "orderNumber": "DASPAR-20261208-ABC123",
  "status": "preparing",
  "createdAt": "2026-12-08T11:00:00.000Z",
  "updatedAt": "2026-12-08T12:00:00.000Z",
  "items": [
    { "productName": "Synthetic speaker", "categoryName": "Audio", "quantity": 2 }
  ],
  "statusHistory": [
    {
      "fromStatus": "confirmed",
      "toStatus": "preparing",
      "changedAt": "2026-12-08T12:00:00.000Z"
    }
  ]
}
```

Customer contact details, delivery address/notes, internal administrator notes, status-change reasons, administrator identities, and financial data are not returned. Requests are rate-limited to 30 per source IP per 15 minutes, and responses are not cacheable.

- `200`: Tracking information found.
- `404`: Token is malformed, unknown, rotated, or expired; the response does not distinguish these cases.
- `429`: Public tracking rate limit reached.
- `503`: Database or request-protection service unavailable.

Reads `orders`, `order_items`, and `order_status_history`; rate-limit events are recorded in `rate_limit_events`.

### `POST /api/admin/orders/:id/notes`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Trusted origin:** Required.

```json
{
  "note": "Customer prefers afternoon delivery."
}
```

Notes are 1–10000 characters and are private.

- `201`: Returns the created note.
- `400`: Invalid order UUID or note.
- `401`: Administrator authentication required.
- `403`: Untrusted origin.
- `404`: Order not found.
- `429`: Mutation rate limit reached.
- `503`: Database unavailable.

Success response:

```json
{
  "id": "00000000-0000-4000-8000-000000000080",
  "orderId": "00000000-0000-4000-8000-000000000040",
  "adminId": "00000000-0000-4000-8000-000000000001",
  "note": "Customer prefers afternoon delivery.",
  "createdAt": "2026-12-08T12:30:00.000Z"
}
```

### `GET /api/admin/orders/:id/notes`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Path parameter:** `id`, order UUID.
- **Success:** `200` with chronological private notes, each containing `id`, `orderId`, `adminId`, `adminEmail`, `note`, and `createdAt`; no notes returns `[]`.
- `400`: Invalid UUID.
- `401`: Missing or expired administrator session.
- `404`: Order not found.
- `503`: Database unavailable.

The only public order endpoint is token-protected tracking described above. There is no public order-detail or internal-note endpoint; full status history and notes remain administrator-only.

## Notifications and email delivery

The application uses a PostgreSQL-backed outbox and the existing Resend integration. Enquiry/order mutations commit their outbox records in the same transaction as the business event. Email is sent asynchronously by the server worker; delivery failures do not roll back the enquiry or order.

Supported events:

| Event | Recipient |
| --- | --- |
| `enquiry_received_admin` | `CONTACT_RECIPIENT_EMAIL` |
| `enquiry_received_customer` | Customer address from the enquiry |
| `enquiry_status_changed` | Customer address, if present |
| `order_created_admin` | `CONTACT_RECIPIENT_EMAIL` |
| `order_created_customer` | Customer address, if present |
| `order_status_changed` | Customer address, if present |

New enquiry receipts are queued for both the business inbox and customer. Enquiry status changes send customer updates; private notes are not sent. Order creation queues a business alert and, when an email was provided, a customer confirmation. Each successful order status transition queues a customer update when an address exists. Converting an enquiry to an order queues the order-created messages and suppresses a duplicate enquiry-resolved message. Assignment and follow-up-response events are not supported by the current domain model. Password-reset emails remain immediate, use the shared Resend transport/templates, and are not stored in the notification outbox because they contain a one-time credential.

Templates send both HTML (with escaped dynamic content) and plain text. Customer messages omit administrator notes, status reasons, contact details not needed by the customer, and tracking tokens. Admin notification APIs mask recipient addresses and omit template payloads. Outbox rows retain only event-specific snapshots and resource references; source contact/order data is read from existing tables when delivering.

Delivery states are `pending`, `processing`, `sent`, and `failed`. The worker polls every 5 seconds by default, claims batches of 10 with PostgreSQL row locks and `SKIP LOCKED`, and reclaims abandoned processing leases after 5 minutes. Failures retry after 1 minute, 5 minutes, 30 minutes, then 2 hours; each automatic cycle is limited to five provider attempts. Administrators may request up to three manual retry cycles for a terminally failed record. A unique event key prevents duplicate queue rows. Delivery is at-least-once across a process crash after provider acceptance but before the sent state commits; Resend acceptance is not proof of inbox delivery.

The worker requires `RESEND_API_KEY` and `EMAIL_FROM`; business alerts use `CONTACT_RECIPIENT_EMAIL`. `NOTIFICATIONS_ENABLED=false` pauses delivery while retaining queued events. `NOTIFICATION_POLL_INTERVAL_MS` configures the polling interval from 1,000 to 300,000 ms. No separate queue infrastructure or preference system is used.

### `GET /api/admin/notifications`

- **Authentication/permission:** Authenticated administrator (`daspar_session`); mutations are not involved.
- **Purpose:** List delivery records without exposing message content.
- **Query parameters:** `page` (1–10000, default 1), `pageSize`/`limit` (1–200, default 100), `status` (`pending|processing|sent|failed`), `type` (one of the six event names above), `recipient` (substring, at most 254 characters), and `createdFrom`/`createdTo` (ISO-8601 timestamps; from must not exceed to).
- **Success:** `200` with a newest-first array and `X-Total-Count`, `X-Page`, `X-Page-Size`, and `X-Total-Pages` headers.

```json
[
  {
    "id": "00000000-0000-4000-8000-000000000022",
    "eventType": "order_status_changed",
    "status": "failed",
    "recipient": "c***@example.test",
    "attemptCount": 5,
    "maxAttempts": 5,
    "manualRetryCount": 0,
    "lastErrorCode": "provider_error",
    "createdAt": "2026-12-09T08:00:00.000Z"
  }
]
```

- `400`: Invalid or unsupported filter.
- `401`: Missing or invalid administrator session.
- `503`: Database unavailable.

### `GET /api/admin/notifications/:id`

- **Authentication/permission:** Authenticated administrator.
- **Path parameter:** `id`, notification UUID.
- **Purpose:** Inspect delivery state and sanitized error code; content and recipient address remain masked.
- **Success:** `200` with the same metadata fields as a list record, including `providerMessageId` when available.
- `400`: Invalid UUID.
- `401`: Missing or invalid administrator session.
- `404`: Notification not found.
- `503`: Database unavailable.

### `GET /api/admin/notifications/stats`

- **Authentication/permission:** Authenticated administrator.
- **Purpose:** Return outbox counts by status.
- **Request parameters/body:** None.
- **Success:** `200`

```json
{ "pending": 2, "processing": 1, "sent": 7, "failed": 3, "total": 13 }
```

- `401`: Missing or invalid administrator session.
- `503`: Database unavailable.

### `POST /api/admin/notifications/:id/retry`

- **Authentication/permission:** Authenticated administrator and trusted origin.
- **Purpose:** Requeue a terminally failed notification for bounded manual retry.
- **Path parameter:** `id`, notification UUID.
- **Request body:** None.
- **Rate limit:** 10 retry operations per administrator per 15 minutes.
- **Success:** `202 {"success":true,"queued":true}`. The retry operation is written to the existing audit log without recipient details.
- `400`: Invalid UUID or unexpected request body.
- `401`: Missing or invalid administrator session.
- `403`: Untrusted origin.
- `404`: Notification not found.
- `409`: Notification is not failed or has reached the three-manual-retry limit.
- `429`: Retry rate limit reached.
- `503`: Database unavailable while queueing the retry. Existing audit-write failures are logged and do not undo a successful retry enqueue.

## Services

### `GET /api/public/services`

- **Access:** Public.
- **Authentication:** None.
- **Query parameters:** None.
- **Success:** `200 OK`

```json
[
  {
    "id": "pa-systems",
    "name": "PA Systems",
    "slug": "pa-systems",
    "summary": "Public address system solutions.",
    "description": "Complete PA system installation and support.",
    "sortOrder": 1
  }
]
```

Only services where `active=true` are returned. Results are ordered by `sortOrder` ascending, then service ID ascending.

The alias `GET /api/services` is also mounted by the public router.

- `503 Service temporarily unavailable` if the database cannot be read.

### `GET /api/public/services/:id`

- **Access:** Public.
- **Authentication:** None.
- **Path parameters:**
  - `id`: lowercase textual service ID; maximum 160 characters.
- **Success:** `200 OK` with the same public service fields shown above.
- **404:** Service missing or inactive.
- **503:** Database unavailable.

Public responses do not include `active`, timestamps, or other administrator-only state.

The alias `GET /api/services/:id` is also mounted by the public router.

### `GET /api/admin/services`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie; no Bearer-token fallback.
- **Query parameters:** None.
- **Success:** `200 OK`

```json
[
  {
    "id": "pa-systems",
    "name": "PA Systems",
    "slug": "pa-systems",
    "summary": "Public address system solutions.",
    "description": "Complete PA system installation and support.",
    "sortOrder": 1,
    "active": true,
    "createdAt": "2026-12-08T10:00:00.000Z",
    "updatedAt": "2026-12-08T10:00:00.000Z"
  }
]
```

Administrator retrieval includes inactive services and is ordered by `sortOrder` ascending, then service ID ascending.

- `401`: Authentication required.
- `503`: Database unavailable.

### `POST /api/admin/services`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Trusted origin:** Required.
- **Request body:**

```json
{
  "name": "PA Systems",
  "slug": "pa-systems",
  "summary": "Professional PA system solutions.",
  "description": "Complete PA system installation and support.",
  "sortOrder": 1,
  "active": true
}
```

Field constraints:

- `name`: string, 1–120 characters, required.
- `slug`: string, 1–160 characters, required, lowercase alphanumeric segments separated by single hyphens.
- `summary`: string, maximum 500 characters, optional.
- `description`: string, maximum 10,000 characters, optional.
- `sortOrder`: integer, at least `1`, required.
- `active`: boolean, optional and defaults to `true`.

The service ID is generated from the name using DASPAR's slug convention. A numeric suffix is used if the generated ID already exists. The slug remains separately enforceable and must be unique.

- `201`: Returns the created service in the administrator response shape.
- `400`: Invalid field type or constraint.
- `401`: Missing or expired administrator session.
- `403`: Untrusted origin.
- `409`: Duplicate slug or generated ID conflict.
- `429`: Service mutation rate limit reached.
- `503`: Database unavailable.

The `CREATE_SERVICE` audit entry includes the administrator identity and service name/ID.

### `PATCH /api/admin/services/:id`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Trusted origin:** Required.
- **Path parameter:** `id`, stable textual service ID.
- **Request body:** Any of the following fields:

```json
{
  "name": "PA Systems and Live Sound",
  "slug": "pa-systems-live-sound",
  "summary": "Updated summary.",
  "description": "Updated description.",
  "sortOrder": 2,
  "active": false
}
```

At least one field is required. Omitted fields remain unchanged. Validation constraints match the create endpoint for each supplied field.

- `200`: Returns the updated administrator service object.
- `400`: Invalid or unknown fields, empty body, or invalid values.
- `401`: Missing or expired administrator session.
- `403`: Untrusted origin.
- `404`: Service ID missing.
- `409`: Another service uses the supplied slug.
- `429`: Service mutation rate limit reached.
- `503`: Database unavailable.

The `UPDATE_SERVICE` audit entry includes the administrator identity and resulting service name/ID.

### `DELETE /api/admin/services/:id`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- **Trusted origin:** Required.
- **Path parameter:** `id`, stable textual service ID.
- **Success:** `200 OK`

```json
{
  "success": true,
  "deletedId": "pa-systems"
}
```

- `401`: Missing or expired administrator session.
- `403`: Untrusted origin.
- `404`: Service ID missing or invalid.
- `429`: Service mutation rate limit reached.
- `503`: Database unavailable.

Deletion does not affect products, categories, enquiries, or other tables.

The `DELETE_SERVICE` audit entry includes the administrator identity and deleted service name/ID.

All services endpoints use the existing JSON error convention:

```json
{
  "error": "The service could not be created."
}
```

Unexpected global errors may additionally include a `requestId` field.

## Response, pagination, and error conventions

There is no single success envelope: catalogue and administrator list endpoints commonly return raw arrays, while mutations return resource objects or small status objects. The exact response is documented with each endpoint. Empty collection results are arrays. JSON validation and business errors generally use `{"error":"..."}`; authentication failures can also include `message`.

The server sets an `X-Request-Id` response header on every request. Its global error handler returns `{"error":"Request could not be completed.","requestId":"..."}` without internal exception details. CORS-origin errors use `403 {"error":"This website origin is not allowed.","requestId":"..."}`. Unknown API paths return `404 {"error":"Endpoint not found"}` (the response header still contains the request ID). Health uses its own `status` response.

| Status | Meaning in this implementation |
| --- | --- |
| `400` | Invalid body/query/path value or rejected upload. Some product create/update persistence errors are also mapped to `400`. |
| `401` | Missing/expired administrator session, invalid login credentials, invalid recovery key, or incorrect current password. Auth middleware may include both `error` and `message`. |
| `403` | Missing production Origin, disallowed Origin, or invalid/expired first-setup authorization. |
| `404` | Unknown endpoint or resource. Several public lookup errors intentionally use the same response for invalid and missing identifiers. |
| `409` | Duplicate/conflicting resource, locked first-owner setup, enquiry-transition conflict, or ineligible retry. Order-status transition validation returns `400`. |
| `413` | JSON or URL-encoded request body exceeds the 32 KiB parser limit; the global handler returns its generic error body. Multipart image-size/file-count failures are mapped to `400` by the upload route. |
| `426` | Production API request used HTTP rather than HTTPS. `GET`/`HEAD /api/health` are exempt. |
| `429` | Database-backed rate limit. Response includes `Retry-After` and `{"error":"Too many requests","message":"...","retryAfter":seconds}`. |
| `500` | Unexpected server error; the global handler returns a generic error body with `requestId`. |
| `503` | Database, session store, provider, rate-limit storage, or other required dependency is unavailable. |

Malformed JSON and global parser failures use the generic error handler and carry a request ID. The server does not expose SQL, provider secrets, or raw exception messages in API errors.

Example global error:

```json
{ "error": "Request could not be completed.", "requestId": "00000000-0000-4000-8000-000000000000" }
```

Only order, inquiry, and notification list routes set `X-Total-Count`, `X-Page`, `X-Page-Size`, and `X-Total-Pages`; they return arrays rather than a pagination envelope. Dashboard recent activity returns its pagination object in JSON. Other collection routes are not paginated. Query parameters and aliases are endpoint-specific; unsupported report/activity/notification filters return `400`, while product catalogue filters are bounded/truncated as described above.

Rate limits are database-backed. Defaults are 5 login attempts/email and 10/IP per 15 minutes; 3 setup attempts/IP per hour; 5 recovery requests/IP and 3/email per 15 minutes; 5 public contact submissions/IP per 15 minutes in production; 30 tracking requests/IP per 15 minutes; 20 category changes/admin, 20 service changes/admin, 30 enquiry changes/admin, 30 order changes/admin, 10 notification retries/admin, and 10 image-cleanup operations/admin per 15 minutes. Image uploads are limited to 12/admin and 20/IP per 15 minutes. The account recovery-key view route has no email in its request, so its recovery limiter uses the shared missing-email bucket in addition to the IP bucket. Login, recovery, and contact limits can be configured where the server exposes the corresponding environment variables.

## Implementation inconsistencies

### Product IDs cannot satisfy order-item validation

`POST /api/admin/products` generates textual slug IDs, but `POST /api/admin/orders` and enquiry conversion require each `items[].productId` to match a UUID before the database lookup. Thus a product returned from the current product-creation API cannot be referenced by those order endpoints under the current validation rules. The documentation records both behaviors as implemented; no application code was changed as part of this documentation task.

## API environment and deployment

The API is unversioned. Production is served over HTTPS at the configured deployment origin; local API defaults to `http://127.0.0.1:5000`. Production requires `DATABASE_URL`, a random `SESSION_SECRET` of at least 32 bytes, exact HTTPS `PUBLIC_ORIGIN` and `CORS_ORIGINS`, and `SERVER_HOST=0.0.0.0`. Cookie behavior is controlled by `COOKIE_SAME_SITE`, `COOKIE_SECURE`, and `SESSION_TTL_HOURS`; owner setup uses temporary `ADMIN_SETUP_TOKEN` and `ADMIN_SETUP_TOKEN_EXPIRES_AT`.

Optional API features use `CLOUDINARY_URL` for product images, `RESEND_API_KEY` and `EMAIL_FROM` for password recovery and email delivery, `CONTACT_RECIPIENT_EMAIL` for business notifications, and `NOTIFICATIONS_ENABLED` / `NOTIFICATION_POLL_INTERVAL_MS` for the outbox worker. Rate-limit tuning variables include `LOGIN_MAX_ATTEMPTS`, `LOGIN_WINDOW_SECONDS`, `CONTACT_MAX_ATTEMPTS`, and `CONTACT_WINDOW_SECONDS`. The complete environment reference and deployment constraints are in [Local setup](LOCAL_SETUP.md#environment-reference) and [Deployment](DEPLOYMENT.md#required-and-optional-settings). Never place secret values in client-side configuration or API requests except the one-time setup/recovery credentials specifically required by their endpoints.

For administrator workflows see [Administrator guide](ADMIN_GUIDE.md); for trust boundaries see [Architecture](ARCHITECTURE.md).

## Dashboard and reporting

All routes in this section require an authenticated administrator session (`daspar_session`). They are mounted only under `/api/admin`; no public aliases are provided. Responses contain aggregate business data and omit customer contact details, private notes, tracking tokens, notification payloads, and provider credentials.

### Reporting date and grouping rules

The overview and report endpoints accept:

- `period`: `7d`, `30d` (default), `90d`, or `365d`.
- `startDate` and `endDate`: strict calendar dates in `YYYY-MM-DD` form. They are interpreted in UTC; both dates are inclusive. Database filters use `created_at >= startDate 00:00:00Z` and `created_at < (endDate + 1 day) 00:00:00Z`.
- `groupBy`: `day`, `week`, `month`, or `year` where listed. Weeks use PostgreSQL's UTC week boundary (Monday).

Use either `period` or explicit dates, not both. If only `startDate` is supplied, the API uses that date and the next 29 days; if only `endDate` is supplied, it uses that date and the previous 29 days. Ranges must be ordered and no longer than five years. Invalid, repeated-shape, unsupported, or SQL-like grouping values return `400`. When omitted, `period=30d` is evaluated against the current UTC date. Comparisons use the immediately preceding range of the same duration. Empty periods return zero-valued summaries and empty trend arrays. All responses identify the applied period and timezone.

### `GET /api/admin/dashboard/overview`

Returns consolidated current catalogue, service, enquiry, order, and notification counts. `receivedInPeriod` is based on enquiry creation time; the other totals are current-state snapshots and are not date-filtered.

```json
{
  "reportingPeriod": {
    "startDate": "2026-12-01",
    "endDate": "2026-12-30",
    "timezone": "UTC",
    "startInclusive": true,
    "endInclusive": true
  },
  "summary": {
    "products": { "total": 30, "available": 24, "unavailable": 6 },
    "productDistributionByCategory": [
      { "categoryId": "audio", "label": "Audio", "productCount": 8 }
    ],
    "categories": { "total": 10, "withProducts": 8, "withoutProducts": 2 },
    "services": { "total": 7, "active": 6, "inactive": 1 },
    "enquiries": {
      "total": 12, "new": 3, "pending": 5, "inProgress": 2,
      "resolved": 4, "closed": 1, "receivedInPeriod": 6
    },
    "orders": {
      "total": 9,
      "byStatus": {
        "draft": 1, "confirmed": 2, "preparing": 1, "ready": 1,
        "out_for_delivery": 1, "delivered": 2, "cancelled": 1
      },
      "pending": 1, "confirmed": 2, "preparing": 1, "ready": 1,
      "dispatched": 1, "delivered": 2, "cancelled": 1
    },
    "notifications": {
      "total": 15, "sent": 12, "pending": 1, "processing": 1,
      "failed": 1, "successRate": 80
    }
  }
}
```

`available` means `availability='in_stock'`; other product availability states are counted as unavailable. Enquiry `pending` means `new` plus `in_progress`. Order `pending` means `draft`; `dispatched` is the `out_for_delivery` state. Notification success rate is sent records divided by all outbox records, expressed as a percentage (zero when there are no records). `groupBy` is not accepted on this snapshot endpoint.

- `400`: invalid or unsupported date filters.
- `401`: missing or expired administrator session.
- `503`: database unavailable.

### `GET /api/admin/dashboard/recent-activity`

Returns a newest-first, paginated stream. Query parameters: `page` (1–10000, default `1`), `pageSize` (1–100, default `50`), and optional `type` from: `order_created`, `order_status_changed`, `order_updated`, `enquiry_received`, `enquiry_status_changed`, `product_created`, `product_updated`, `product_deleted`, `product_images_changed`, `category_created`, `category_updated`, `category_deleted`, `service_created`, `service_updated`, `service_deleted`, `notification_failed`, `notification_retry_requested`.

Activity is assembled from orders and status history, enquiries and status history, selected order/product/category/service audit actions, notification retries, and notifications currently in terminal `failed` state. Status reasons, audit details, admin identities, and customer data are not included. Since product/category/service change activity relies on audit logs, older changes predating audit coverage are not reconstructed.

```json
{
  "activities": [
    {
      "id": "order-status:00000000-0000-4000-8000-000000000022",
      "type": "order_status_changed",
      "timestamp": "2026-12-10T10:00:00.000Z",
      "entityType": "order",
      "entityId": "00000000-0000-4000-8000-000000000002",
      "summary": "Order status changed from confirmed to preparing"
    }
  ],
  "pagination": { "page": 1, "pageSize": 50, "total": 1, "totalPages": 1 }
}
```

- `400`: invalid pagination or activity type.
- `401`: missing or expired administrator session.
- `503`: database unavailable.

### `GET /api/admin/reports/orders`

Accepts the common date filters and `groupBy`. Returns orders created in the period, counts grouped by their **current** status, cancellation count/rate, and time buckets with order and cancellation counts. `orderValueByCurrency` includes only non-cancelled orders and keeps currencies separate; it is order value, not revenue. Each currency row has `currency`, `orderCount`, `orderValue`, and `averageOrderValue`.

```json
{
  "reportingPeriod": { "startDate": "2026-12-01", "endDate": "2026-12-30", "timezone": "UTC", "startInclusive": true, "endInclusive": true, "groupBy": "day" },
  "summary": {
    "totalOrders": 9,
    "ordersByStatus": { "draft": 1, "confirmed": 2, "preparing": 1, "ready": 1, "out_for_delivery": 1, "delivered": 2, "cancelled": 1 },
    "cancelledOrders": 1,
    "cancellationRate": 11.11,
    "orderValueByCurrency": [{ "currency": "KES", "orderCount": 8, "orderValue": "125000.00", "averageOrderValue": "15625.00" }]
  },
  "trends": [{ "date": "2026-12-01T00:00:00.000Z", "count": 2, "cancelled": 0 }],
  "comparison": { "previousTotalOrders": 6, "change": 3, "percentChange": 50 }
}
```

`orderValue` and `averageOrderValue` are decimal strings to preserve monetary precision. `percentChange` is `null` when the previous period had no orders. Groups with no records are omitted from trend arrays.

### `GET /api/admin/reports/enquiries`

Accepts the common date filters and `groupBy`. `totalEnquiries`, status counts, and trends concern enquiries created in the selected period; status counts are their current statuses. `resolvedInPeriod` counts distinct enquiries whose first recorded transition to `resolved` occurred within the period. `averageResolutionMinutes` is measured from enquiry creation to that first resolution and is `null` when no qualifying resolution exists. Resolution timing is only available for enquiries with a recorded status-history transition.

```json
{
  "reportingPeriod": { "startDate": "2026-12-01", "endDate": "2026-12-30", "timezone": "UTC", "startInclusive": true, "endInclusive": true, "groupBy": "day" },
  "summary": {
    "totalEnquiries": 12,
    "enquiriesByStatus": { "new": 3, "in_progress": 2, "resolved": 5, "closed": 2 },
    "resolvedInPeriod": 4,
    "averageResolutionMinutes": 186.5
  },
  "trends": [{ "date": "2026-12-01T00:00:00.000Z", "count": 3 }],
  "comparison": { "previousTotalEnquiries": 8, "totalChange": 4, "previousResolvedInPeriod": 2, "resolvedChange": 2 }
}
```

### `GET /api/admin/reports/products`

Accepts the common date filters and `groupBy`. Product totals, availability, category distribution, and top five categories are current catalogue snapshots. The period applies only to `trends`, which counts products created in that period. Category rows with no products remain in `productsByCategory`; `topCategories` contains up to five non-empty categories, ordered by product count.

```json
{
  "reportingPeriod": { "startDate": "2026-12-01", "endDate": "2026-12-30", "timezone": "UTC", "startInclusive": true, "endInclusive": true, "groupBy": "day" },
  "summary": {
    "totalProducts": 30,
    "availableProducts": 24,
    "unavailableProducts": 6,
    "productsByCategory": [{ "categoryId": "audio", "label": "Audio", "productCount": 8 }],
    "topCategories": [{ "categoryId": "audio", "label": "Audio", "productCount": 8 }]
  },
  "trends": [],
  "comparison": null
}
```

### `GET /api/admin/reports/revenue`

Accepts `period`, `startDate`, and `endDate` (not `groupBy`). The API does **not** claim revenue: the schema has no payment, settlement, or verification records, so `confirmedRevenue` is always `null` and `revenueAvailable` is `false`. `orderValueByCurrency` is the sum and count of non-cancelled order totals created in the period, grouped by currency; it is not evidence that customers paid. Monetary values are decimal strings. Previous-period order values are returned for comparison, also grouped by currency.

```json
{
  "reportingPeriod": { "startDate": "2026-12-01", "endDate": "2026-12-30", "timezone": "UTC", "startInclusive": true, "endInclusive": true },
  "summary": {
    "totalOrders": 9,
    "cancelledOrders": 1,
    "orderValueByCurrency": [{ "currency": "KES", "orderCount": 8, "orderValue": "125000.00" }],
    "confirmedRevenue": null,
    "revenueAvailable": false,
    "revenueLimitation": "Payment and settlement records are not implemented; order value is not confirmed revenue."
  },
  "comparison": { "previousOrderValueByCurrency": [] }
}
```

### `GET /api/admin/reports/notifications`

Accepts the common date filters and `groupBy`. Counts include notification outbox records created in the selected period, grouped by their current delivery state and event type. `successRate` is sent divided by all such records, as a percentage. `trends` use notification creation time. `failureTrends` count records that are currently terminally failed, bucketed by their latest `updated_at`; the schema does not retain every individual delivery attempt, so this is not an attempt-level failure history.

```json
{
  "reportingPeriod": { "startDate": "2026-12-01", "endDate": "2026-12-30", "timezone": "UTC", "startInclusive": true, "endInclusive": true, "groupBy": "day" },
  "summary": {
    "total": 15, "sent": 12, "pending": 1, "processing": 1, "failed": 1,
    "successRate": 80,
    "byType": [{ "type": "order_created_admin", "count": 3 }]
  },
  "trends": [{ "date": "2026-12-01T00:00:00.000Z", "total": 4, "sent": 3, "failed": 1 }],
  "failureTrends": [{ "date": "2026-12-01T00:00:00.000Z", "failed": 1 }],
  "comparison": {
    "previousTotal": 12, "previousSent": 10, "previousFailed": 1,
    "totalChange": 3, "sentChange": 2, "failedChange": 0
  }
}
```

All reports return `400` for invalid query values, `401` without an administrator session, and `503` when PostgreSQL is unavailable. SQL aggregations run in PostgreSQL with parameterized dates and grouping values; activity is paginated in the database.
