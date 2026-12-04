import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const viteCli = path.join(projectRoot, "node_modules", "vite", "bin", "vite.js");
const command = process.argv[2];

if (command !== "serve" && command !== "preview") {
  console.error("Usage: node scripts/run-vite.mjs <serve|preview>");
  process.exit(1);
}

const port = process.env.PORT || "3000";
const args = [viteCli, "--config", "vite.config.js"];

if (command === "preview") args.push("preview");
args.push("--host", "0.0.0.0", "--port", port, "--strictPort");

const child = spawn(process.execPath, args, {
  cwd: projectRoot,
  stdio: "inherit",
});

child.on("error", (error) => {
  console.error(`Unable to start Vite: ${error.message}`);
  process.exitCode = 1;
});

child.on("exit", (code, signal) => {
  process.exitCode = signal ? 1 : (code ?? 1);
});
