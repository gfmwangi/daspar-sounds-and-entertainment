const configuredBaseUrl = import.meta.env.VITE_API_BASE_URL || "";

function normalizeBaseUrl(value) {
  const trimmed = String(value || "").trim();
  if (!trimmed) return "";
  return trimmed.replace(/\/+$/, "");
}

export function apiUrl(path) {
  const baseUrl = normalizeBaseUrl(configuredBaseUrl);
  const requestPath = String(path || "");
  const normalizedPath = requestPath.startsWith("/") ? requestPath : `/${requestPath}`;
  return `${baseUrl}${normalizedPath}`;
}

export function apiFetch(path, options) {
  return fetch(apiUrl(path), options);
}
