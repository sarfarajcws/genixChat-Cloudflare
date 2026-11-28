import { API_BASE_URL } from "./config.js";

/** Thin fetch wrapper. The session lives in an HTTP-only cookie; JS never sees the token. */
export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields ?? {};
  }
}

let unauthorizedHandler = null;
export const onUnauthorized = (fn) => {
  unauthorizedHandler = fn;
};

/**
 * @param {string} path  e.g. "/rooms"
 * @param {{ method?: string, body?: unknown, raw?: { data: Blob, type: string }, signal?: AbortSignal }} options
 */
export async function api(path, { method = "GET", body, raw, signal } = {}) {
  const headers = {
    // CSRF defence: the server rejects state-changing requests without this header, and browsers
    // only allow it cross-origin after a CORS preflight for our own frontend origin.
    "X-Genix-Client": "web",
  };
  let payload;
  if (raw) {
    headers["Content-Type"] = raw.type;
    payload = raw.data;
  } else if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    payload = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(`${API_BASE_URL}${path}`, { method, credentials: "include", headers, body: payload, signal, cache: "no-store" });
  } catch (err) {
    if (err.name === "AbortError") throw err;
    throw new ApiError(0, "NETWORK", "Can't reach Genix. Check your connection and try again.");
  }

  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);

  if (!res.ok) {
    const e = data?.error ?? {};
    if (res.status === 401 && e.code === "UNAUTHORIZED") unauthorizedHandler?.(e.message);
    if (res.status === 413 && !e.code) throw new ApiError(413, "PAYLOAD_TOO_LARGE", "That file is too large.");
    if (res.status >= 500 && !e.code) throw new ApiError(res.status, "SERVER_UNAVAILABLE", "Genix is unavailable right now. Try again in a moment.");
    throw new ApiError(res.status, e.code ?? "UNKNOWN", e.message ?? "Something went wrong. Try again.", e.details?.fields);
  }
  return data;
}
