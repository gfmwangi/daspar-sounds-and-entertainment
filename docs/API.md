# API Reference

The Express application serves JSON under `/api`. Routes are mounted from `server/app.js`, `server/routes/public.js`, and `server/routes/admin.js`. Unless otherwise stated, request and response bodies use JSON. The app allows credentialed CORS only from exact configured origins, and mutating routes require a trusted origin. Admin endpoints require the `daspar_session` cookie except for public setup status, setup, sign-in, session status, and recovery flows.

## Health

| Method and path | Access | Behavior |
| --- | --- | --- |
| `GET /api/health` | Public | Pings PostgreSQL. Returns `200 {"status":"healthy"}` when available, otherwise `503 {"status":"unavailable"}`. `HEAD` is also exempt from production HTTP rejection. |

## Public catalogue and inquiries

The public router is mounted at both `/api/public` and `/api`, so both route prefixes below are available where listed.

| Method and path | Behavior |
| --- | --- |
| `GET /api/public/products` and `GET /api/products` | Returns product array. Optional `category` and `q` query values are bounded to 80 and 100 characters. `category=all` does not filter by category. Database failure returns `503`. |
| `GET /api/public/products/:id` and `GET /api/products/:id` | Returns one product or `404`. Database failure returns `503`. |
| `GET /api/public/categories` and `GET /api/categories` | Returns categories ordered by sort order and ID, or `503` if unavailable. |
| `POST /api/public/contact-inquiries` and `POST /api/contact-inquiries` | Requires trusted origin, validates name/email/subject/message, applies database-backed rate limiting, then transactionally saves the inquiry and queues notification events. |

Contact JSON fields are `name`, `email`, `subject`, and `message`. Limits are name 1–120 characters, email up to 254 characters, subject 1–160 characters, and message 1–10,000 characters. A `201` response confirms that the inquiry and its notification outbox records were committed; it does not confirm email-provider acceptance or inbox delivery. A database or outbox-write failure returns `503` and rolls back both records.

Newly submitted enquiries receive lifecycle status `new`. Public inquiry responses do not expose lifecycle status, status history or internal administrator notes.

## Administrator setup and sessions

| Method and path | Auth | Behavior |
| --- | --- | --- |
| `GET /api/admin/setup/status` | Public | Returns `{setupComplete}`; does not reveal the setup token. |
| `POST /api/admin/setup` | Trusted origin; temporary setup authorization | Creates the first administrator only. Requires `setupAuthorizationToken`, `email`, `password`, and `confirmPassword`; password length is 12–128 and must match. Rate-limited. Returns `409` after setup is locked. |
| `POST /api/admin/session` | Trusted origin | Validates credentials, creates a database session, and sets the HttpOnly `daspar_session` cookie. Invalid credentials return `401`; throttled attempts return `429`. |
| `GET /api/admin/session` | Cookie optional | Returns `{authenticated:false}` or authenticated user identity. Invalid/expired cookie is cleared. |
| `DELETE /api/admin/session` | Trusted origin | Deletes the current session, clears the cookie, and returns `{success:true}` when confirmed. |

Setup tokens are supplied only in the POST JSON body and are checked against private `ADMIN_SETUP_TOKEN` and `ADMIN_SETUP_TOKEN_EXPIRES_AT` configuration. The database permanently locks first setup after success. No public registration endpoint exists.

## Password and recovery

| Method and path | Auth | Behavior |
| --- | --- | --- |
| `POST /api/admin/password-reset/request` | Trusted origin | Requests a single-use email reset link, expiring after 30 minutes. Requires Resend key, sender, and public origin. Returns generic `202` messaging when configured; it does not confirm inbox delivery. If recovery is unconfigured, returns `503` and states no email was sent and no password changed. |
| `POST /api/admin/password-reset/complete` | Trusted origin | Requires `token`, `password`, and `confirmPassword`. Token must be valid, unused, and unexpired; password length is 12–128. Successful reset revokes sessions. |
| `POST /api/admin/recovery-key/reset` | Trusted origin | Requires administrator `email`, `recoveryKey`, `password`, and `confirmPassword`. On success changes password, revokes all sessions, rotates the key, and returns the replacement key once. |
| `POST /api/admin/account/recovery-key/view` | Admin + trusted origin | Requires current password; returns the stored recovery key only after verification. Rate-limited. |
| `POST /api/admin/account/recovery-key/rotate` | Admin + trusted origin | Requires current password and returns a replacement key; the old key stops working. |
| `PATCH /api/admin/account/email` | Admin + trusted origin | Requires a valid email and current password. Email is case-insensitively unique; success revokes sessions and requires sign-in again. |
| `POST /api/admin/account/password` | Admin + trusted origin | Requires current password and matching new password/confirmation. Success revokes sessions and requires sign-in again. |
| `GET /api/admin/account` | Admin | Returns email and role, never the recovery key. |

All recovery endpoints have database-backed rate limits. Passwords are never returned by the API.

## Administrator operations

| Method and path | Auth | Behavior |
| --- | --- | --- |
| `GET /api/admin/stats` | Admin | Returns `totalProducts`, `inStock`, and distinct `totalPhotos`. |
| `GET /api/admin/dashboard/overview` | Admin | Returns aggregate product, category, service, enquiry, order, and notification metrics. |
| `GET /api/admin/dashboard/recent-activity` | Admin | Returns paginated, sanitized business and administrative activity. |
| `GET /api/admin/reports/orders` | Admin | Returns period-based order counts, status distribution, cancellation, order-value, and trend data. |
| `GET /api/admin/reports/enquiries` | Admin | Returns enquiry status, volume, resolution, and comparison data. |
| `GET /api/admin/reports/products` | Admin | Returns current catalogue distribution and period-based creation trends. |
| `GET /api/admin/reports/revenue` | Admin | Returns order value by currency; confirmed revenue is unavailable without payment records. |
| `GET /api/admin/reports/notifications` | Admin | Returns notification delivery counts, type distribution, and delivery trends. |
| `GET /api/admin/inquiries?page=1&pageSize=100&status=new&search=` | Admin | Returns a compatibility-preserved inquiry array, newest first, with pagination/filter/search support. Existing `limit` remains accepted. |
| `GET /api/admin/products` | Admin | Returns products; supports the same bounded `category` and `q` query values as public catalogue. |
| `POST /api/admin/products` | Admin + trusted origin | Creates a product from name, category ID, description, specifications, and availability. Image URLs supplied in the request are ignored; images use the upload route. Returns `201`. |
| `PATCH /api/admin/products/:id` | Admin + trusted origin | Updates only name, category ID, description, specifications, or availability. Empty/unknown fields are rejected. Returns `404` if absent. |
| `DELETE /api/admin/products/:id` | Admin + trusted origin | Deletes product and queues unreferenced provider assets for cleanup. Response includes `imageCleanupPending`. |
| `GET /api/admin/products/:id/images` | Admin | Returns ordered image metadata and whether each is the primary image. |
| `POST /api/admin/products/:id/images` | Admin + trusted origin | Multipart field name `photos`; up to 10 JPEG/PNG/WebP/AVIF files, each up to 10 MiB. Requires configured Cloudinary. Query `replace=true` replaces existing images; otherwise appends. |
| `DELETE /api/admin/products/:id/images` | Admin + trusted origin | JSON `{assetUrl}` removes an image and queues any now-unreferenced provider asset for cleanup. |
| `GET /api/admin/image-cleanup` | Admin | Returns pending/uncertain cleanup state and whether Cloudinary is configured. |
| `POST /api/admin/image-cleanup/retry` | Admin + trusted origin | Manually retries eligible cleanup work; pending state is retained on provider failure or uncertain “not found” outcomes. Rate-limited. |
| `GET /api/admin/audit-logs` | Admin | Returns the newest audit events (repository default 200). |
| `GET /api/admin/notifications` | Admin | Returns paginated outbox records with optional status/type/recipient/date filters. Recipient addresses are masked; message content is not returned. |
| `GET /api/admin/notifications/stats` | Admin | Returns notification counts by delivery state. |
| `GET /api/admin/notifications/:id` | Admin | Returns delivery metadata for one notification; does not expose message payload or full recipient address. |
| `POST /api/admin/notifications/:id/retry` | Admin + trusted origin | Queues an eligible failed notification for bounded manual retry; audited and rate-limited. |
| `GET /api/admin/categories` | Admin | Returns all categories ordered by `sortOrder`, including stable category IDs and groups. |
| `POST /api/admin/categories` | Admin + trusted origin | Creates a category from `{label, categoryGroup}`. Returns `201` with the category. Duplicate labels return `409`; database ID/sort conflicts return a generic `409`. |
| `PATCH /api/admin/categories/:id` | Admin + trusted origin | Updates optional `{label,categoryGroup}` fields without changing the category ID. Existing product denormalized category labels/groups are synchronized. Returns `404` for unknown categories and `409` for duplicate labels. |
| `DELETE /api/admin/categories/:id` | Admin + trusted origin | Deletes an unused category. Returns `409` with a product count when products reference the category. Returns `404` for unknown categories. |

Product validation limits names to 120 characters, category IDs to 80, descriptions to 10,000, specifications to 50 entries (labels up to 120 and values up to 500 characters), and image references to 100 entries of at most 2,048 characters. Availability is one of `in_stock`, `out_of_stock`, or `pending`.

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
  - `createdFrom`: optional ISO-8601 timestamp.
  - `createdTo`: optional ISO-8601 timestamp.
- **Sorting:** newest `createdAt` first.
- **Success:** `200 OK` with an order array.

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

- `201`: Returns the created order, including items.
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

- `200`: Returns the updated order.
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

- `201`: Returns the created order.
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

### `GET /api/admin/orders/:id/notes`

- **Access:** Administrator.
- **Authentication:** `daspar_session` cookie.
- Returns chronological private notes.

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

## Common failures and security behavior

- `400`: invalid input, upload rejected, or invalid recovery data.
- `401`: missing/expired session, invalid credentials, or failed current-password verification.
- `403`: untrusted origin or invalid/expired setup authorization.
- `404`: unknown route, product, or asset target.
- `409`: setup already complete or duplicate administrator email.
- `426`: production request is not HTTPS, except health probes.
- `429`: rate limit reached; response includes `Retry-After` and `retryAfter` where available.
- `503`: database/provider unavailable or operation could not be confirmed.

Unexpected errors use a bounded generic JSON response with a request ID. Server diagnostics avoid returning internal exception details to clients. See [Administrator guide](ADMIN_GUIDE.md) for owner workflows and [Architecture](ARCHITECTURE.md) for trust boundaries.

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
