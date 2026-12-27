const identifier = /^[0-9a-f]{32}$/u;
const kinds = new Set(["clips", "template", "story"]);

export function parseProjectRoute(location) {
  const url = new URL(typeof location === "string" ? location : `${location.pathname}${location.search}`, "http://clipr.local");
  if (url.pathname === "/") return { page: "home" };
  if (/^\/publishing\/?$/u.test(url.pathname)) return { page: "publishing" };
  const create = /^\/new\/([^/]+)\/?$/u.exec(url.pathname);
  if (create && kinds.has(create[1])) {
    const key = url.searchParams.get("key");
    return !key || identifier.test(key) ? { page: "new", kind: create[1], key } : { page: "missing" };
  }
  const project = /^\/projects\/([0-9a-f]{32})\/?$/u.exec(url.pathname);
  if (project) {
    const jobId = url.searchParams.get("job");
    if (jobId && !identifier.test(jobId)) return { page: "missing" };
    const framingAssetId = url.searchParams.get("frame"), cutId = url.searchParams.get("cut"), time = url.searchParams.get("time");
    const clipReview = url.searchParams.get("review");
    if (clipReview !== null) {
      if (!jobId || (clipReview !== "source" && !identifier.test(clipReview)) || framingAssetId || cutId ||
          time !== null || url.searchParams.get("view") === "draft") return { page: "missing" };
      return { page: "project", projectId: project[1], jobId, draftView: false, clipReview };
    }
    if (framingAssetId || cutId || time !== null) {
      const timeUs = time === null ? 0 : Number(time);
      if (!jobId || !identifier.test(framingAssetId || "") || !identifier.test(cutId || "") ||
          (time !== null && !/^\d+$/u.test(time)) || !Number.isSafeInteger(timeUs) || timeUs < 0 || url.searchParams.get("view") === "draft") return { page: "missing" };
      return { page: "project", projectId: project[1], jobId, draftView: false, framingAssetId, cutId, timeUs };
    }
    return { page: "project", projectId: project[1], jobId, draftView: url.searchParams.get("view") === "draft" };
  }
  return { page: "missing" };
}

export function projectHref(projectId, { jobId, draftView, framingAssetId, cutId, timeUs = 0, clipReview } = {}) {
  if (!identifier.test(projectId) || (jobId && !identifier.test(jobId))) throw new Error("Invalid project route.");
  if (clipReview != null) {
    if (!jobId || draftView || framingAssetId || cutId || timeUs !== 0 ||
        (clipReview !== "source" && !identifier.test(clipReview))) throw new Error("Invalid clip review route.");
    return `/projects/${projectId}?job=${jobId}&review=${clipReview}`;
  }
  if (framingAssetId || cutId) {
    if (!jobId || draftView || !identifier.test(framingAssetId || "") || !identifier.test(cutId || "") ||
        !Number.isSafeInteger(timeUs) || timeUs < 0) throw new Error("Invalid framing route.");
    return `/projects/${projectId}?job=${jobId}&frame=${framingAssetId}&cut=${cutId}&time=${timeUs}`;
  }
  return `/projects/${projectId}${jobId ? `?job=${jobId}` : draftView ? "?view=draft" : ""}`;
}

export function newProjectHref(kind, key) {
  if (!kinds.has(kind) || (key && !identifier.test(key))) throw new Error("Invalid project type.");
  return `/new/${kind}${key ? `?key=${key}` : ""}`;
}

export function navigateProject(path, { replace = false } = {}) {
  if (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//") || path.includes("\\") ||
      parseProjectRoute(path).page === "missing") throw new Error("Invalid Clipr route.");
  globalThis.history[replace ? "replaceState" : "pushState"](null, "", path);
  globalThis.dispatchEvent(new Event("popstate"));
}
