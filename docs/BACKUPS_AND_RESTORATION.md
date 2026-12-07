# Backups and Restoration

## Scope and responsibility

The repository includes manual encrypted PostgreSQL backup, verification, and restore commands. This documentation describes those procedures only; it does not establish that a backup was created, verified, restored, copied off-host, scheduled, or retained.

The repository does not schedule recurring backups, upload backup files, provide off-site retention, or replace Neon or other database-provider snapshots/PITR. No production recovery drill or recurring backup operation has been documented as performed. Keep encrypted files in durable protected storage separate from the application filesystem, and keep the decryption key separately protected. A successful command is not proof of an off-host copy or a tested application recovery.

Use a secured operator machine with network access to the intended database. Confirm the selected host's own backup/recovery facilities as well.

## Prerequisites and key

Install PostgreSQL client utilities `pg_dump` and `pg_restore`, and configure a private `DATABASE_URL`. Set `BACKUP_ENCRYPTION_KEY` to a unique 32-byte key represented by exactly 64 hexadecimal characters. Generate it locally, for example:

```bash
openssl rand -hex 32
```

Enter the output directly into the appropriate private environment store. Do not print it to logs, commit it, share it with the backup file, or reuse it across environments. Losing the key makes the encrypted backup unreadable.

Optional settings are `BACKUP_DIR` (default `backups`, resolved relative to project root unless absolute) and `BACKUP_RETENTION_DAYS` (default 30; allowed range 1–3650). Backup creation prunes only expired files matching the generated DASPAR encrypted-backup filename format. The default backup path is Git-ignored.

## Create a backup

```bash
npm run db:backup
```

The command runs `pg_dump --format=custom --no-owner --no-acl --no-password`, streaming the dump directly through AES-256-GCM encryption. The output is named `daspar-<UTC timestamp>-<random suffix>.pgdump.enc`; the file is written with restrictive permissions where supported. The encrypted format contains a format marker, key identifier, random IV, ciphertext, and authentication tag. Database URLs and application secrets are not passed as command-line arguments to PostgreSQL utilities; supported connection settings are translated to libpq environment variables, and diagnostics are bounded/redacted.

Copy the encrypted file to a separate durable private location and verify that the copy is complete. Do not store the only copy on a temporary application host.

## Verify without restoring

```powershell
npm run db:verify-backup -- "C:\secure\path\to\daspar-<timestamp>-<suffix>.pgdump.enc"
```

Verification authenticates and decrypts the file, checks its key identifier, and invokes `pg_restore --list` against a temporary plaintext archive. It does not supply a database target, does not restore or clean database objects, and does not change the encrypted input file. Temporary plaintext is removed when the operation completes or fails.

A successful check proves that the configured key authenticated the encrypted bytes and that `pg_restore` can read the archive list. It does not prove that a database restoration is possible, has been performed, or has restored the application correctly. It also does not establish a production recovery capability. Run a separate real restoration drill against an explicitly designated disposable database before relying on recovery procedures.

## Restore to a disposable target

**Restore is destructive.** The command uses `pg_restore --clean --if-exists --single-transaction`, which replaces database objects in its configured target. Never restore until the operator independently verifies the destination, encrypted backup, key, and recovery plan. Do not use a production target for a drill.

The restore requires `RESTORE_CONFIRM` to exactly match the effective target derived from the connection settings used by `pg_restore`:

```text
RESTORE_DASPAR_DATABASE:<effective-host>[/<non-default-port>]/<database>
```

For the default port `5432`, the host only is included:

```powershell
$env:RESTORE_CONFIRM = "RESTORE_DASPAR_DATABASE:127.0.0.1/daspar_test_isolated"
npm run db:restore -- "C:\secure\path\to\daspar-<timestamp>-<suffix>.pgdump.enc"
Remove-Item Env:RESTORE_CONFIRM
```

For a non-default port, include it after the host, such as `db.example.internal:5544/app_database`. IPv6 with a non-default port uses brackets, for example `[2001:db8::1]:5544/app_database`. If one `hostaddr` is configured, its address is used as the effective host. Missing, malformed, multi-host, service-based, repeated, or unsupported connection options are rejected instead of guessed. The confirmation value is not logged.

The confirmation is a guardrail, not independent proof that the target is safe. Confirm `DATABASE_URL` and any `PG*` overrides privately before executing. The tool uses the same resolved host/port/database settings to bind confirmation and invoke `pg_restore`, then removes its temporary decrypted dump on success or failure. After restore, verify migrations, `/api/health`, catalogue and administrator access, integrations, and data before reopening traffic.

## Restoration drill checklist

1. Select and independently verify a disposable PostgreSQL database and host; confirm the name and effective host/port.
2. Use a copy of the encrypted backup and the correct private key. Do not expose either in logs or source control.
3. Run `npm run db:verify-backup -- <file>` first.
4. Set an exact `RESTORE_CONFIRM` for the disposable target, run restore, then remove the variable.
5. Confirm the temporary plaintext archive is gone and the encrypted input still exists.
6. Start the application against the restored disposable database and check health, migrations, catalogue, owner authentication, and any enabled provider integrations.
7. Record the drill date, backup identity, target class (not credentials), outcome, and follow-up actions in an approved private operational record.

For the underlying environment variables and provider prerequisites see [Local setup](LOCAL_SETUP.md) and [Deployment](DEPLOYMENT.md). For schema relationships see [Database](DATABASE.md).

## Operations status

No backup, verification, restoration, migration, database, or recovery command was executed as part of this documentation review. Commands in this document are procedures for an authorized operator to run later; command examples must not be mistaken for evidence that they have been performed or that Neon/Render recovery has been established.
