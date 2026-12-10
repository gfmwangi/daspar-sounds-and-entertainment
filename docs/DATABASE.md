# Database

## PostgreSQL and startup

The full-stack application requires PostgreSQL through `DATABASE_URL`. `Database.init()` verifies connectivity, applies migrations from `server/db/migrations/`, then seeds the initial catalogue. Each migration runs in its own transaction while holding a PostgreSQL advisory transaction lock. Applied versions are recorded in `schema_migrations`; the runner skips recorded versions and does not rewrite applied migration files.

The catalogue seed comes from `client/src/data/products.js` and is recorded in `catalog_seed_runs` under a stable seed key. The current source contains 30 products and 10 categories. Inserts are conflict-safe and run only once, so later administrator edits are not replaced at restart.

## Tables and relationships

| Table | Purpose and relationships |
| --- | --- |
| `schema_migrations` | Applied migration version and timestamp. |
| `categories` | Stable category IDs, labels, groups, and display ordering. |
| `products` | Product details, JSONB specifications and image URLs, availability, timestamps; `category_id` references `categories.id` with update cascade and delete restriction. |
| `admins` | Administrator identity, salt, scrypt password hash, and fixed `admin` role. Email has a case-insensitive unique index. |
| `admin_setup_state` | Singleton permanent first-setup timestamp and recovery-key verifier/encrypted copy. A check constraint keeps the verifier and ciphertext paired. |
| `sessions` | HMAC-hashed opaque session token, expiry, and administrator reference; deleting an admin cascades to sessions. |
| `password_reset_tokens` | Hashed one-time token, expiry/use state, and administrator reference; deleting an admin cascades to tokens. |
| `contact_inquiries` | Customer name, email, subject, message, and creation time. |
| `product_image_assets` | Provider URL and ID metadata linked to a product; deleting a product cascades to asset metadata. |
| `pending_cloudinary_image_deletions` | Durable deletion/uncertain-upload cleanup queue with attempts, backoff, reason, and timestamps. |
| `cloudinary_image_upload_reservations` | Temporary provider-ID reservation for an upload and product; reservation expiry permits cleanup recovery. |
| `audit_logs` | Administrator action, email, optional product ID, details, and timestamp. |
| `rate_limit_events` | Hashed rate-limit bucket and event time used by database-backed request limits. |
| `catalog_seed_runs` | Idempotency record and counts for initial catalogue seeding. |
| `services` | Public service catalogue with stable IDs, unique slugs, positive sort order, active state, and timestamps. |
| `enquiry_status_history` | Append-only lifecycle transitions for enquiries, including previous/new status, administrator, reason, and timestamp. |
| `enquiry_notes` | Private append-only administrator notes linked to enquiries and administrators. |
| `orders` | Administrator-created customer orders, financial totals, delivery details, optional enquiry source, lifecycle status, and a hashed expiring tracking token. |
| `order_items` | Immutable product snapshots, quantities, agreed unit prices, and line totals for an order. |
| `order_status_history` | Append-only order lifecycle transitions and administrator reasons. |
| `order_notes` | Private append-only administrator notes linked to orders. |
| `notification_outbox` | Transactional enquiry/order email events with deduplication, bounded retries, lease-based processing, and delivery status. |

### Enquiry lifecycle fields

`contact_inquiries` is extended with:

```sql
status TEXT NOT NULL DEFAULT 'new'
  CHECK (status IN ('new', 'in_progress', 'resolved', 'closed'))
updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

Migration `009_enquiry_lifecycle.sql` backfills existing rows to `status='new'` and sets `updated_at` to `created_at` where it was previously absent.

`enquiry_status_history` stores append-only transitions and is protected against updates/deletes by PostgreSQL triggers. It references both the enquiry and administrator responsible.

`enquiry_notes` stores append-only private administrator notes. It is protected against updates/deletes by PostgreSQL triggers and has no public API or public response field.

The `services` table has this structure:

```sql
id TEXT PRIMARY KEY
name VARCHAR(120) NOT NULL
slug VARCHAR(160) NOT NULL UNIQUE
summary VARCHAR(500) NOT NULL DEFAULT ''
description TEXT NOT NULL DEFAULT ''
sort_order INTEGER NOT NULL CHECK (sort_order > 0)
active BOOLEAN NOT NULL DEFAULT TRUE
created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
```

Migration `008_services.sql` creates `services_active_sort_order_idx ON (active, sort_order, id)`. The slug unique constraint supplies uniqueness enforcement.

Migration `008_services.sql` seeds:

| ID | Name | Slug | Sort order |
|---|---|---|---:|
| `pa-systems` | PA Systems | `pa-systems` | 1 |
| `sound-engineering` | Sound Engineering | `sound-engineering` | 2 |
| `installation-maintenance` | Installation and Maintenance | `installation-maintenance` | 3 |
| `cctv-installation` | CCTV Installation | `cctv-installation` | 4 |
| `speaker-repair` | Speaker Repair | `speaker-repair` | 5 |
| `electrical-electronics-maintenance` | Electrical and Electronics Maintenance | `electrical-electronics-maintenance` | 6 |
| `electrical-engineering` | Electrical Engineering | `electrical-engineering` | 7 |

Seeding uses `ON CONFLICT(id) DO NOTHING`, so rerunning the SQL preserves administrator edits and does not replace existing IDs.

The JSONB `products.images` array is the ordered public image URL list. `product_image_assets` adds provider IDs for managed Cloudinary assets; legacy/static image URLs may have no corresponding provider row. The first array item is treated as the primary image by the admin UI.

## Migration history

| Version | File | Effect |
| --- | --- | --- |
| 001 | `001_initial_schema.sql` | Core catalogue, admin, session, password reset, inquiry, image asset, audit, rate-limit, seed-run tables and indexes. |
| 002 | `002_one_time_owner_setup_and_recovery_key.sql` | Singleton setup lock and recovery-key hash/ciphertext state. |
| 003 | `003_cloudinary_image_cleanup.sql` | Initial durable Cloudinary deletion queue. |
| 004 | `004_cloudinary_upload_reservations.sql` | Upload reservations and cleanup retry/started timestamps. |
| 005 | `005_cloudinary_uncertain_upload_cleanup.sql` | Cleanup reason, uncertain-upload timestamp, constraint, and partial index. |
| 006 | `006_legacy_cloudinary_cleanup_uncertain.sql` | Reclassifies older ambiguous queue rows as uncertain uploads while preserving their history. |
| 007 | `007_uncertain_cloudinary_cleanup_default.sql` | Locks and reclassifies remaining legacy rows, then defaults new queue rows to `uncertain_upload` unless code states otherwise. |
| 008 | `008_services.sql` | Creates the services table and indexes, adds positive sort-order validation, and idempotently seeds seven initial DASPAR services. |
| 009 | `009_enquiry_lifecycle.sql` | Extends `contact_inquiries` with lifecycle status and updated timestamps, creates append-only status-history and private-note tables, indexes, constraints, and append-only protections. |
| 010 | `010_orders.sql` | Creates order, order-item, order-status-history, and private order-note tables with financial constraints, enquiry linkage, indexes, and append-only triggers. |
| 011 | `011_order_tracking.sql` | Adds nullable tracking-token hash/expiry fields and a unique partial index, preserving existing orders without issued tokens. |
| 012 | `012_notification_outbox.sql` | Creates the transactional notification outbox with event/resource constraints, deduplication, delivery states, bounded automatic/manual retry counts, and queue/filter indexes. |
| 013 | `013_reporting_indexes.sql` | Adds indexes for product creation trends, globally ordered enquiry/order status activity, and currently failed notification activity. |

Migration `007` deliberately preserves queue retry metadata. Migration tests require the local isolated database `daspar_test_isolated` at `127.0.0.1:5432` and verify migration history before running. Never run that test against another database.

### Order tables

Migration `010_orders.sql` creates:

- `orders`: UUID order ID, unique human-readable order number, customer information, optional unique source enquiry reference, lifecycle status, three-letter currency, numeric financial totals, delivery fields, and timestamps.
- `order_items`: immutable product and category snapshots, JSONB specifications snapshot, quantity, NUMERIC unit price, NUMERIC line total, and timestamps.
- `order_status_history`: append-only previous/new status, responsible administrator, reason and timestamp.
- `order_notes`: append-only private administrator notes.

Migration `011_order_tracking.sql` adds `tracking_token_hash` and `tracking_token_expires_at` to `orders`. Only SHA-256 token hashes are stored; each token is unique, expires after 90 days, and rotation replaces the previously valid hash.

Migration `012_notification_outbox.sql` creates `notification_outbox`. The row is inserted in the same PostgreSQL transaction as its enquiry/order event. Unique `dedupe_key` values suppress duplicate logical events. `event_data` contains only event-specific status snapshots; contact/order details are read from their existing source tables at delivery. Automatic attempts are capped at five; administrators may request at most three manual retry cycles for terminal failures.

Migration `013_reporting_indexes.sql` adds non-destructive indexes used by date-bounded catalogue reports and recent activity. It does not add or alter business data or historical migrations.

Monetary columns use `NUMERIC(12,2)`. Order status, item quantity, financial values and enquiry linkage are constrained in PostgreSQL. Status history and order notes are protected from updates/deletes by database triggers.

## Transactions and operational behavior

- Product writes and image association/cleanup queue updates use transactions and parameterized SQL.
- First administrator creation is guarded by a transaction-scoped advisory lock and a permanent singleton state row.
- Password/email changes and password recovery revoke active sessions. Emergency recovery rotates the recovery key in the same transaction.
- Cloudinary operations coordinate using advisory locks and durable reservations so cleanup does not delete assets still referenced by a product or an in-progress upload.
- Rate limits are recorded in PostgreSQL and fail closed with `503` if request-protection storage is unavailable.
- Enquiry and order notification events are enqueued transactionally in `notification_outbox`. Worker claims use `FOR UPDATE SKIP LOCKED` and expiring leases; email provider failures are recorded without rolling back business records.
- No automatic data-retention purge is implemented for inquiries or audit logs in the inspected repository.

## Applying migrations

The normal server startup runs migrations automatically. For a deliberate operator-managed migration, use:

```bash
npm run db:migrate
```

The command uses the configured `DATABASE_URL`; verify that target independently first. Migration SQL is part of the application history and should be extended with a new numbered file rather than edited after use.

See [Local setup](LOCAL_SETUP.md) for a disposable database and [Backups and restoration](BACKUPS_AND_RESTORATION.md) before any recovery operation.
