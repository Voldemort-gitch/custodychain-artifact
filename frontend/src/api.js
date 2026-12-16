/**
 * Thin fetch client for the CustodyChain API.
 *
 * The base URL comes from REACT_APP_API_BASE_URL. When it is unset - local
 * development - requests go to the relative /api path which the Vite dev
 * server proxies to the Express backend.
 */
const BASE = (import.meta.env.REACT_APP_API_BASE_URL || "/api").replace(/\/+$/, "");

/** Thrown for every non-2xx response; carries the API's stable error code. */
export class ApiRequestError extends Error {
  constructor(message, code, status) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "content-type": "application/json" },
    ...options,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = body?.error?.message || `Request failed with status ${res.status}`;
    throw new ApiRequestError(message, body?.error?.code, res.status);
  }
  return body;
}

export const get = (path) => api(path);
export const post = (path, data) =>
  api(path, { method: "POST", body: JSON.stringify(data ?? {}) });
