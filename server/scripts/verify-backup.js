import { loadBackupEnvironment } from "./load-backup-environment.js";
import { verifyBackup } from "./verify-backup-operation.js";

loadBackupEnvironment();

verifyBackup({ inputPath: process.argv[2] }).then(() => {
  console.log("Backup encryption and PostgreSQL archive validation succeeded; no database was restored.");
}).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
