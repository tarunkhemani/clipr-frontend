const trimBase = value => value.trim().replace(/\/+$/u, "");

export function resolveApiConfig(env = {}) {
  const legacy = trimBase(env.VITE_API_BASE_URL || "/api");
  const projectDefault = legacy.endsWith("/api") ? `${legacy}/v1` : `${legacy}/api/v1`;
  return { legacy, project: trimBase(env.VITE_PROJECT_API_BASE_URL || projectDefault) };
}

const config = resolveApiConfig(import.meta.env || {});
export const API_BASE = config.legacy;
export const PROJECT_API_BASE = config.project;

export function legacyUrl(path) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
    throw new Error("Invalid Clipr API path.");
  }
  return `${API_BASE}${path}`;
}
