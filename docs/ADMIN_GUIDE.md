# Administrator Guide

The administrator workspace is for the authorized DASPAR business owner. Initial access is owner-controlled; there is no public registration or default account. This guide describes application behavior and does not grant authorization to create or change an account.

## First-time setup

The owner opens `/admin/setup.html` only after the backend reports setup incomplete and a temporary authorization token is configured. The backend requires a valid token and expiry, email address, and matching password of 12–128 characters. The database locks setup atomically after the first account is created. The token is not used for normal sign-in and should be removed from the host's private settings immediately after setup.

GitHub Pages serves static customer assets and must not be used as an administrator interface. The client disables setup and login on `github.io`. Use only the Render-hosted HTTPS administrator pages. Administrator authentication on Render has not been established as fully verified by this documentation change.

## Sign in and sessions

At `/admin/login.html`, the browser first checks backend and setup status. Credential fields remain disabled when the backend cannot be reached or on GitHub Pages. Successful sign-in sets the `HttpOnly` session cookie. The configured session lifetime defaults to 12 hours and can be set from 1 to 168 hours. Sign out deletes the current server session and clears the cookie. Password/email changes and successful password recovery revoke active sessions.

## Dashboard

The dashboard reveals its content only after the backend validates the session and all protected dashboard data loads. Existing dashboard data continues to use the compatibility-preserved statistics and catalogue/inquiry APIs. The backend also exposes authenticated aggregate APIs for overview, paginated recent activity, and order, enquiry, product, revenue, and notification reports. Reporting dates are interpreted as inclusive UTC calendar dates, and results use PostgreSQL aggregations. The product/revenue reports do not establish paid revenue: the application has no payment records.

### Products

- Create products with a name, category, description, specifications, and availability.
- Edit allowed product fields and availability; category, name, description, specification, and image constraints are enforced by the API.
- Delete requires explicit UI confirmation. Deleting a product removes its database record and schedules cleanup for unreferenced managed images.
- Product prices are inquiry-based; the application does not implement checkout or payment processing.

### Customer inquiries

The protected Inquiries view lists submitted name, email, subject, message, and timestamp and provides a reply-by-email link. New inquiry alerts and customer receipts are queued transactionally and delivered by the backend worker. A successful contact submission means the inquiry and notifications were queued, not that an email reached an inbox. Failed delivery can be inspected and retried through the protected notification API.

### Product image storage

Image uploads require `CLOUDINARY_URL`. The API allows up to 10 JPEG, PNG, WebP, or AVIF images per request and 10 MiB per file. It checks file signatures, uses generated provider IDs, reserves IDs in PostgreSQL before uploading, and associates metadata transactionally. Temporary upload files are removed after the request.

The dashboard displays cleanup status and offers a manual retry. A background retry runs at startup and every five minutes. Ordinary confirmed deletion or provider “not found” completes that queue item. An uncertain upload reported “not found” remains queued with backoff because an upload may complete late. Pending items are not falsely reported as deleted; configure Cloudinary and retry when it is available.

## Account settings and recovery

- View account email and role in Account Settings.
- Change email only after supplying the current password; a successful change requires signing in again.
- Change password by supplying the current password and matching new password/confirmation (12–128 characters); active sessions are revoked.
- View the emergency recovery key only after verifying the current password. Rotate it only after current-password verification; the previous key then becomes invalid. Store the replacement privately.
- Email password recovery requires Resend configuration and a valid one-time link that expires after 30 minutes. Provider acceptance does not guarantee inbox delivery.
- The emergency recovery-key reset requires the account email, current recovery key, and matching new password. Success revokes sessions and rotates the key. Save the replacement immediately.

Changing `SESSION_SECRET` invalidates sessions and can prevent decryption of the saved recovery-key copy. The owner may rotate the key after signing in again. If both password and recovery key are unavailable, contact the authorized maintainer about the private CLI reset process; never expose CLI credentials publicly.

## Audit history

The protected API exposes recent audit records through `GET /api/admin/audit-logs`. Product, account, setup, and authentication operations write audit events on a best-effort basis; a failed audit insert is logged server-side and does not necessarily undo the business operation. Audit log entries are not a substitute for provider or infrastructure audit logs.

## Troubleshooting

- **Login disabled:** confirm you are not on GitHub Pages, the API is reachable, and setup status can be read.
- **Setup rejected:** verify the temporary token and expiry through the private host settings; do not send the token in a support request.
- **Images unavailable:** check whether Cloudinary is configured. Product metadata can still be saved separately from failed image uploads.
- **Cleanup remains pending:** review cleanup status, confirm Cloudinary availability, and use the manual retry. Uncertain uploads may remain queued after “not found” responses.
- **Recovery email unavailable:** no reset email is sent when required Resend settings are missing or the provider does not accept it. Use the separate emergency recovery key.
- **Dashboard unavailable:** do not retry destructive operations blindly. Reconnect, reload, and confirm persisted state before repeating an action.

Related references: [API](API.md), [Deployment](DEPLOYMENT.md), [Database](DATABASE.md), and [Backups and restoration](BACKUPS_AND_RESTORATION.md).
