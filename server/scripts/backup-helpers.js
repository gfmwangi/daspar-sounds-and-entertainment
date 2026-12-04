import crypto from "node:crypto";
import { isIP } from "node:net";
import { spawn } from "node:child_process";

const libpqEnvironmentByOption = new Map([
  ["hostaddr", "PGHOSTADDR"], ["sslnegotiation", "PGSSLNEGOTIATION"],
  ["channel_binding", "PGCHANNELBINDING"], ["service", "PGSERVICE"], ["servicefile", "PGSERVICEFILE"],
  ["require_auth", "PGREQUIREAUTH"], ["options", "PGOPTIONS"], ["application_name", "PGAPPNAME"],
  ["sslmode", "PGSSLMODE"], ["sslcompression", "PGSSLCOMPRESSION"], ["sslcert", "PGSSLCERT"],
  ["sslkey", "PGSSLKEY"], ["sslcertmode", "PGSSLCERTMODE"], ["sslrootcert", "PGSSLROOTCERT"],
  ["sslcrl", "PGSSLCRL"], ["sslcrldir", "PGSSLCRLDIR"], ["sslsni", "PGSSLSNI"],
  ["requirepeer", "PGREQUIREPEER"], ["ssl_min_protocol_version", "PGSSLMINPROTOCOLVERSION"],
  ["ssl_max_protocol_version", "PGSSLMAXPROTOCOLVERSION"], ["gssencmode", "PGGSSENCMODE"],
  ["krbsrvname", "PGKRBSRVNAME"], ["gsslib", "PGGSSLIB"], ["gssdelegation", "PGGSSDELEGATION"],
  ["connect_timeout", "PGCONNECT_TIMEOUT"], ["client_encoding", "PGCLIENTENCODING"],
  ["target_session_attrs", "PGTARGETSESSIONATTRS"], ["load_balance_hosts", "PGLOADBALANCEHOSTS"],
  ["min_protocol_version", "PGMINPROTOCOLVERSION"], ["max_protocol_version", "PGMAXPROTOCOLVERSION"],
]);

function decoded(value) {
  try { return decodeURIComponent(value); } catch { throw new Error("DATABASE_URL contains invalid percent encoding."); }
}

export function runtimeEnvironment(inherited = process.env) {
  const environment = {};
  for (const name of ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "LC_CTYPE", "SYSTEMROOT", "WINDIR", "LD_LIBRARY_PATH", "DYLD_LIBRARY_PATH", "PGPASSFILE"]) {
    if (inherited[name] !== undefined) environment[name] = inherited[name];
  }
  return environment;
}

function connectionParameter(params, key, uriValue, inherited, environmentName, fallback) {
  if (params.has(key)) return params.get(key);
  if (uriValue !== undefined && uriValue !== null && uriValue !== "") return uriValue;
  if (inherited[environmentName] !== undefined) return inherited[environmentName];
  return fallback;
}

function validatePort(port) {
  if (!/^\d+$/.test(String(port))) throw new Error("PostgreSQL port is invalid.");
  const parsed = Number(port);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) throw new Error("PostgreSQL port is invalid.");
  return String(parsed);
}

function normalizedHost(value, label) {
  const host = String(value || "");
  if (!host || /[,/\s\\\u0000-\u001f\u007f]/.test(host)) throw new Error(`PostgreSQL ${label} is missing, malformed, or ambiguous.`);
  if (host.startsWith("[") || host.endsWith("]")) {
    if (host.startsWith("[") && host.endsWith("]") && isIP(host.slice(1, -1)) === 6) return host.slice(1, -1);
    throw new Error(`PostgreSQL ${label} is malformed.`);
  }
  if (host.includes(":") && isIP(host) !== 6) throw new Error(`PostgreSQL ${label} is malformed.`);
  return host;
}

export function postgresClientEnvironment(databaseUrl = process.env.DATABASE_URL, {
  databaseSsl = process.env.DATABASE_SSL === "true",
  inheritedEnvironment = process.env,
} = {}) {
  let url;
  try { url = new URL(databaseUrl); } catch { throw new Error("DATABASE_URL is not a valid PostgreSQL connection URL."); }
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new Error("DATABASE_URL must use PostgreSQL.");
  const params = url.searchParams;
  const seen = new Set();
  for (const key of params.keys()) {
    if (seen.has(key)) throw new Error(`DATABASE_URL repeats the PostgreSQL connection option '${key}'.`);
    seen.add(key);
  }

  const environment = runtimeEnvironment(inheritedEnvironment);
  const hostaddr = connectionParameter(params, "hostaddr", undefined, inheritedEnvironment, "PGHOSTADDR", "");
  if ((params.has("hostaddr") || inheritedEnvironment.PGHOSTADDR !== undefined) && !hostaddr) {
    throw new Error("PostgreSQL hostaddr is malformed.");
  }
  const host = connectionParameter(params, "host", url.hostname, inheritedEnvironment, "PGHOST", hostaddr);
  const port = validatePort(connectionParameter(params, "port", url.port, inheritedEnvironment, "PGPORT", "5432"));
  const database = connectionParameter(params, "dbname", decoded(url.pathname.replace(/^\//, "")), inheritedEnvironment, "PGDATABASE", "");
  const user = connectionParameter(params, "user", decoded(url.username), inheritedEnvironment, "PGUSER", "");
  const password = connectionParameter(params, "password", decoded(url.password), inheritedEnvironment, "PGPASSWORD", "");
  if (!host || !database || !user) throw new Error("DATABASE_URL must include a PostgreSQL host, database, and user.");

  environment.PGHOST = normalizedHost(host, "host");
  if (hostaddr) {
    const address = normalizedHost(hostaddr, "hostaddr");
    if (isIP(address) === 0) throw new Error("PostgreSQL hostaddr must be a single IP address.");
    environment.PGHOSTADDR = address;
  }
  environment.PGPORT = port;
  environment.PGDATABASE = String(database);
  environment.PGUSER = String(user);
  if (password !== undefined && password !== "") environment.PGPASSWORD = String(password);

  for (const [key, value] of params.entries()) {
    if (["host", "hostaddr", "port", "dbname", "user", "password"].includes(key)) continue;
    if (key === "ssl") {
      if (!/^(true|false)$/i.test(value) || params.has("sslmode")) {
        throw new Error("DATABASE_URL has an ambiguous or invalid 'ssl' connection option.");
      }
      environment.PGSSLMODE = value.toLowerCase() === "true" ? "require" : "disable";
      continue;
    }
    const environmentName = libpqEnvironmentByOption.get(key);
    if (!environmentName) {
      throw new Error(`DATABASE_URL contains the unsupported PostgreSQL connection option '${key}'. Backup utilities will not silently drop provider connection options.`);
    }
    environment[environmentName] = value;
  }

  if (!environment.PGSSLMODE) environment.PGSSLMODE = databaseSsl ? "verify-full" : "prefer";
  if (!environment.PGAPPNAME) environment.PGAPPNAME = "daspar-secure-backup";
  return environment;
}

export function resolvePostgresTarget(environment) {
  if (environment.PGSERVICE || environment.PGSERVICEFILE) {
    throw new Error("PostgreSQL service-based targets cannot be safely bound to restore confirmation.");
  }
  const host = environment.PGHOSTADDR || environment.PGHOST;
  const normalized = normalizedHost(host, "restore host");
  const database = String(environment.PGDATABASE || "");
  if (!/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,62}$/.test(database)) {
    throw new Error("PostgreSQL restore database is missing or contains unsupported connection-string characters.");
  }
  const port = validatePort(environment.PGPORT || "5432");
  const confirmationHost = port === "5432"
    ? normalized
    : isIP(normalized) === 6 ? `[${normalized}]:${port}` : `${normalized}:${port}`;
  return {
    host: normalized,
    port,
    database,
    confirmation: `RESTORE_DASPAR_DATABASE:${confirmationHost}/${database}`,
  };
}

export class PostgresUtilityError extends Error {}

function sanitizedUtilityStderr(stderr, environment) {
  let message = String(stderr || "").replace(/\u0000/g, "").trim();
  message = message.replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, "[connection string redacted]");
  for (const [name, value] of Object.entries(environment)) {
    if (!name.startsWith("PG")) continue;
    if (!value) continue;
    message = message.replaceAll(String(value), `[${name} redacted]`);
  }
  message = message.replace(/\b(pgpassword|pgpassfile|pguser|pghost|pghostaddr|pgdatabase|pgport|password|passfile|user|host|hostaddr|database|dbname|port|sslkey|sslcert|sslrootcert)\s*[=:]\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1=[connection detail redacted]");
  return message.slice(0, 4000);
}

export function waitForPostgresUtility(child, binary, environment) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let captured = 0;
    let truncated = false;
    const maxCapture = 16_384;
    child.stderr?.on("data", (chunk) => {
      if (captured >= maxCapture) {
        truncated = true;
        return;
      }
      const source = Buffer.from(chunk);
      const bounded = source.subarray(0, maxCapture - captured);
      chunks.push(bounded);
      captured += bounded.length;
      if (bounded.length < source.length) truncated = true;
    });
    child.once("error", () => reject(new PostgresUtilityError(`${binary} could not be started. Install the PostgreSQL client tools and retry.`)));
    child.once("close", (code) => {
      if (code === 0) return resolve();
      const detail = truncated
        ? "Additional PostgreSQL utility diagnostics were omitted because the output exceeded the safety limit."
        : sanitizedUtilityStderr(Buffer.concat(chunks).toString("utf8"), environment);
      const suffix = detail ? ` Details: ${detail}` : "";
      reject(new PostgresUtilityError(`${binary} failed with exit code ${code ?? "unknown"}.${suffix}`));
    });
  });
}

export function runPostgresUtility(binary, args, env = postgresClientEnvironment()) {
  return new Promise((resolve, reject) => {
    const child = spawn(binary, args, { env, stdio: ["ignore", "ignore", "pipe"] });
    waitForPostgresUtility(child, binary, env).then(resolve, reject);
  });
}

export function backupEncryptionKey() {
  const value = process.env.BACKUP_ENCRYPTION_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(value)) {
    throw new Error("BACKUP_ENCRYPTION_KEY must be configured as a private 64-character hexadecimal key.");
  }
  return Buffer.from(value, "hex");
}

export function backupKeyId(key) {
  return crypto.createHash("sha256").update(key).digest("hex").slice(0, 12);
}

export function backupRetentionDays() {
  const days = Number.parseInt(process.env.BACKUP_RETENTION_DAYS || "30", 10);
  if (!Number.isInteger(days) || days < 1 || days > 3650) throw new Error("BACKUP_RETENTION_DAYS must be an integer from 1 to 3650.");
  return days;
}
