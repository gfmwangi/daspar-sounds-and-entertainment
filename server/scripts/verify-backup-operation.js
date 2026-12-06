import path from "node:path";
import { runtimeEnvironment, runPostgresUtility } from "./backup-helpers.js";
import { withDecryptedBackup } from "./backup-archive.js";

export async function verifyBackup({
  inputPath,
  utilityRunner = runPostgresUtility,
  decryptBackup = withDecryptedBackup,
  runtime = process.env,
} = {}) {
  if (!inputPath) throw new Error("Provide the encrypted backup file path as the first argument.");

  await decryptBackup(path.resolve(inputPath), (plaintextPath) => utilityRunner(
    "pg_restore",
    ["--list", plaintextPath],
    runtimeEnvironment(runtime),
  ));

  return { verified: true };
}
