import path from "node:path";
import {
  postgresClientEnvironment,
  resolvePostgresTarget,
  runPostgresUtility,
} from "./backup-helpers.js";
import { withDecryptedBackup } from "./backup-archive.js";

export async function restoreBackup({
  inputPath,
  confirmation,
  databaseUrl = process.env.DATABASE_URL,
  databaseSsl = process.env.DATABASE_SSL === "true",
  inheritedEnvironment = process.env,
  utilityRunner = runPostgresUtility,
  decryptBackup = withDecryptedBackup,
} = {}) {
  if (!inputPath) throw new Error("Provide the encrypted backup file path as the first argument.");

  const postgresEnvironment = postgresClientEnvironment(databaseUrl, { databaseSsl, inheritedEnvironment });
  const target = resolvePostgresTarget(postgresEnvironment);
  if (confirmation !== target.confirmation) {
    throw new Error("Restore refused. Confirmation must exactly match the effective configured PostgreSQL host and database.");
  }

  const resolvedInputPath = path.resolve(inputPath);
  await decryptBackup(resolvedInputPath, (plaintextPath) => utilityRunner("pg_restore", [
    "--clean", "--if-exists", "--no-owner", "--no-acl", "--exit-on-error", "--single-transaction",
    "--dbname", target.database, plaintextPath,
  ], postgresEnvironment));

  return { host: target.host, port: target.port, database: target.database };
}
