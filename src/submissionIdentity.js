// Browser storage remembers identities; accepted work is persisted by the server.
export function browserStorage() {
  try { return globalThis.localStorage || null; } catch { return null; }
}

export function readStored(storage, key) {
  try { return JSON.parse(storage?.getItem(key) || "null"); } catch { return null; }
}

export function writeStored(storage, key, value) {
  try {
    if (value === null) storage?.removeItem(key);
    else storage?.setItem(key, JSON.stringify(value));
  } catch { /* Keep the active client's identity when browser storage is unavailable. */ }
}

export const newSubmissionId = () => globalThis.crypto.randomUUID();

export function localClientId(storage = browserStorage()) {
  let value = readStored(storage, "clipr:client-id");
  if (typeof value !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(value)) {
    value = newSubmissionId();
    writeStored(storage, "clipr:client-id", value);
  }
  return value;
}

export function requestFingerprint(path, options = {}) {
  let body = options.body;
  if (body instanceof FormData) {
    body = [...body.entries()].map(([name, value]) => [name, typeof value === "string" ? value.trim() :
      { name: value.name || "", size: value.size, type: value.type, lastModified: value.lastModified || 0 }]);
    body.sort((a, b) => a[0].localeCompare(b[0]));
  }
  // This fingerprint selects a retry key. The server independently verifies
  // exact text and uploaded bytes using SHA-256 before accepting work.
  const text = JSON.stringify([path, options.method || "POST", body ?? null]);
  let hash = 0xcbf29ce484222325n;
  for (const char of text) hash = BigInt.asUintN(64, (hash ^ BigInt(char.codePointAt(0))) * 0x100000001b3n);
  return hash.toString(16).padStart(16, "0");
}

export function submissionHeaders(clientId, key, original) {
  const headers = new Headers(original);
  headers.set("X-Clipr-Client-ID", clientId);
  if (key) headers.set("Idempotency-Key", key);
  return Object.fromEntries(headers.entries());
}
