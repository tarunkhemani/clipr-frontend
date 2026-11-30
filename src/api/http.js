import { legacyUrl } from "./config.js";

export function requestError(message, status) {
  const error = new Error(message);
  error.status = status;
  error.ambiguous = status === undefined || status >= 500;
  return error;
}

export async function requestJson(path, options = {}, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(legacyUrl(path), options);
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw requestError("Cannot reach Clipr. Check the connection and try again.");
  }
  let data;
  try { data = await response.json(); } catch { /* A proxy may return an HTML error. */ }
  if (!response.ok) {
    const detail = data?.detail ?? data?.error;
    const message = typeof detail === "string" ? detail : detail?.message;
    const error = requestError(message || `Request failed (HTTP ${response.status}). Please try again.`, response.status);
    error.code = typeof detail === "object" ? detail?.code : undefined;
    throw error;
  }
  if (!data || typeof data !== "object") throw requestError("Clipr returned an invalid response. Please try again.");
  return data;
}
