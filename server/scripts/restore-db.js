import "../config.js";
import { restoreBackup } from "./restore-operation.js";

restoreBackup({
  inputPath: process.argv[2],
  confirmation: process.env.RESTORE_CONFIRM,
}).then(() => {
  console.log("Database restore completed. Verify application health and data before reopening customer/admin traffic.");
}).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
