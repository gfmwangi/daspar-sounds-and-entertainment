export function sanitizeStartupDiagnostic(error) {
  const rawMessage = typeof error?.message === "string" ? error.message : String(error ?? "Unknown error");
  const message = rawMessage
    .replace(/postgres(?:ql)?:\/\/[^\s"'<>]+/gi, "[redacted PostgreSQL connection URL]")
    .replace(/(\b(?:password|passwd|secret|token|api[_-]?key)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1[redacted]")
    .replace(/(\b(?:DATABASE_URL|SESSION_SECRET|CLOUDINARY_URL|RESEND_API_KEY)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi, "$1[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim()
    .slice(0, 400);
  const name = String(error?.name || "Error").replace(/[^a-zA-Z0-9_.-]/g, "").slice(0, 80) || "Error";
  const code = typeof error?.code === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(error.code) ? ` (${error.code})` : "";
  return `${name}${code}: ${message || "No diagnostic message available."}`;
}
