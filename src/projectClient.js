import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import schema from "./contracts/schema.js";
import { PROJECT_API_BASE } from "./api/config.js";
import { browserStorage, localClientId, submissionHeaders } from "./submissionIdentity.js";

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema(schema);
const validators = new Map();

export function checked(name, value) {
  if (!validators.has(name)) validators.set(name, ajv.compile({ $ref: `clipr-v1#/$defs/${name}` }));
  if (!validators.get(name)(value)) throw new Error(`Invalid ${name} contract. Reload Clipr and retry.`);
  return value;
}

export class ProjectApiError extends Error {
  constructor(status, body) {
    super(body.error.message);
    this.name = "ProjectApiError";
    this.status = status;
    this.code = body.error.code;
    this.currentRevision = body.current_revision;
    this.retryable = body.error.retryable;
    this.ambiguous = status >= 500;
  }
}

const id = value => {
  if (!/^[0-9a-f]{32}$/.test(value)) throw new Error("Invalid project or asset identifier.");
  return value;
};

// XHR exposes native upload progress, including completion of the transfer
// while the server is still decoding and validating the video.
function sendUpload(url, { body, headers, signal }, onProgress) {
  const xhr = new XMLHttpRequest();
  const abort = () => xhr.abort();
  const aborted = () => new DOMException("Upload cancelled.", "AbortError");
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(aborted()); return; }
    xhr.open("POST", url);
    for (const [key, value] of Object.entries(headers)) xhr.setRequestHeader(key, value);
    const progress = event => {
      if (event.lengthComputable && event.total > 0) onProgress(event.loaded, event.total);
    };
    xhr.upload.onprogress = progress;
    xhr.upload.onload = progress;
    xhr.onabort = () => reject(aborted());
    xhr.onerror = xhr.ontimeout = () => reject(new Error("Upload connection interrupted."));
    xhr.onload = () => {
      if (xhr.status === 0) { reject(new Error("No upload response.")); return; }
      resolve(new Response(xhr.responseText || null, { status: xhr.status }));
    };
    signal?.addEventListener("abort", abort, { once: true });
    xhr.send(body);
  }).finally(() => signal?.removeEventListener("abort", abort));
}

export function createProjectClient({ base = PROJECT_API_BASE, fetchImpl = fetch, storage = browserStorage(), clientId = localClientId(storage) } = {}) {
  async function request(path, contract, { method = "GET", body, signal, key, onUploadProgress } = {}) {
    const isForm = body instanceof FormData;
    let response;
    try {
      const options = {
        method, signal, headers: submissionHeaders(clientId, key, body && !isForm ? { "Content-Type": "application/json" } : undefined),
        body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
      };
      const url = base + path;
      response = onUploadProgress && typeof XMLHttpRequest !== "undefined"
        ? await sendUpload(url, options, onUploadProgress)
        : await fetchImpl(url, options);
    } catch (error) {
      if (error.name === "AbortError") throw error;
      throw new Error("Cannot reach Clipr. Check the connection and retry; your draft is kept in this tab.");
    }
    let result;
    try { result = await response.json(); } catch { throw new Error(`Invalid Clipr response (HTTP ${response.status}).`); }
    if (!response.ok) throw new ProjectApiError(response.status, checked("ErrorResponse", result));
    if (contract.endsWith("[]")) {
      if (!Array.isArray(result)) throw new Error("Invalid Clipr list response.");
      return result.map(value => checked(contract.slice(0, -2), value));
    }
    return checked(contract, result);
  }
  function assetUrl(assetId, { inline = false, jobId } = {}) {
    const params = new URLSearchParams();
    if (inline) params.set("inline", "true");
    if (jobId != null) params.set("job_id", id(jobId));
    return base + "/assets/" + id(assetId) + "/content" + (params.size ? "?" + params : "");
  }

  async function checkAssetContent(assetId, signal, kind = "video", jobId) {
    if (!["video", "image"].includes(kind)) throw new Error("Invalid preview media kind.");
    const path = assetUrl(assetId, { inline: true, jobId });
    let response;
    try {
      response = await fetchImpl(path, {
        signal, headers: submissionHeaders(clientId, null, { Range: "bytes=0-0" }),
      });
    } catch (error) {
      if (error.name === "AbortError") throw error;
      throw new Error("Cannot reach Clipr. Check the connection and retry the file check.");
    }
    if (!response.ok) {
      let body;
      try { body = await response.json(); } catch { throw new Error("The file check returned an invalid response (HTTP " + response.status + ")."); }
      throw new ProjectApiError(response.status, checked("ErrorResponse", body));
    }
    try {
      if (!response.headers.get("content-type")?.startsWith(kind + "/")) {
        throw new Error("The saved file is not a playable " + kind + " response. Retry the file check.");
      }
    } finally {
      await response.body?.cancel();
    }
  }
  return {
    checkAssetContent,
    capabilities: signal => request("/capabilities", "VersionedCapabilities", { signal }),
    limits: signal => request("/limits", "LocalLimits", { signal }),
    resources: signal => request("/resources", "ResourceStatus", { signal }),
    retention: signal => request("/retention", "RetentionStatus", { signal }),
    assetRetention: (assetId, signal) => request(`/assets/${id(assetId)}/retention`, "AssetLifecycle", { signal }),
    executionUsage: (executionId, signal) => request(`/executions/${id(executionId)}`, "ExecutionUsage", { signal }),
    list: (signal, options) => request(`/projects${options ? `?limit=${options.limit ?? 100}&offset=${options.offset ?? 0}` : ""}`, "Project[]", { signal }),
    summaries: (signal, { limit = 40, offset = 0, archived = false } = {}) =>
      request(`/project-summaries?limit=${limit}&offset=${offset}${archived ? "&archived=true" : ""}`, "ProjectSummary[]", { signal }),
    summary: (projectId, signal) => request(`/project-summaries/${id(projectId)}`, "ProjectSummary", { signal }),
    create: (body, signal, key) => request("/projects", "Project", { method: "POST", body: checked("ProjectCreate", body), signal, key }),
    get: (projectId, signal) => request(`/projects/${id(projectId)}`, "Project", { signal }),
    workspace: (projectId, signal) => request(`/projects/${id(projectId)}/draft`, "ProjectWorkspace", { signal }),
    saveDraft: (projectId, body, signal) => request(`/projects/${id(projectId)}/draft`, "ProjectWorkspace", {
      method: "PUT", body: checked("DraftSave", body), signal,
    }),
    createCreation: (projectId, body, signal) => request(`/projects/${id(projectId)}/creations`, "Job", {
      method: "POST", body: checked("ProjectCreationRequest", { ...body, client_id: body.client_id ?? clientId }), signal,
    }),
    revision: (projectId, revision = "current", signal) => {
      if (revision !== "current" && (!Number.isSafeInteger(revision) || revision < 1)) throw new Error("Invalid revision.");
      return request(`/projects/${id(projectId)}/revisions/${revision}`, "ProjectRevision", { signal });
    },
    // On 409 the caller keeps its unsaved snapshot and loads currentRevision for merging.
    save: (projectId, body, signal) => request(`/projects/${id(projectId)}/revisions`, "ProjectRevision", {
      method: "POST", body: checked("RevisionSave", body), signal,
    }),
    update: (projectId, body, signal) => request(`/projects/${id(projectId)}`, "Project", {
      method: "PATCH", body: checked("ProjectUpdate", body), signal,
    }),
    attach: (projectId, body, signal) => request(`/projects/${id(projectId)}/assets`, "ProjectRevision", {
      method: "POST", body: checked("AssetReference", body), signal,
    }),
    upload: (file, signal, sourceJobId, onUploadProgress, forAutomaticClips = false) => {
      const body = new FormData(); body.append("file", file);
      const path = sourceJobId ? `/jobs/${id(sourceJobId)}/source-upload` : forAutomaticClips ? "/assets/clip-source" : "/assets/upload";
      return request(path, "Asset", { method: "POST", body, signal, onUploadProgress });
    },
    importYouTube: (url, signal) => request("/assets/youtube", "Asset", {
      method: "POST", body: checked("YouTubeImport", { url }), signal,
    }),
    asset: (assetId, signal) => request(`/assets/${id(assetId)}`, "Asset", { signal }),
    createProxy: (assetId, spec = {}, signal) => request(`/assets/${id(assetId)}/proxies`, "AnalysisProxy", {
      method: "POST", body: checked("ProxySpec", spec), signal,
    }),
    proxies: (assetId, signal) => request(`/assets/${id(assetId)}/proxies`, "AnalysisProxy[]", { signal }),
    proxy: (proxyId, signal) => request(`/proxies/${id(proxyId)}`, "AnalysisProxy", { signal }),
    frameMap: (assetId, signal) => request(`/assets/${id(assetId)}/content`, "FrameMap", { signal }),
    transcribe: (assetId, options = {}, signal) => request(`/assets/${id(assetId)}/transcriptions`, "SpeechAnalysis", {
      method: "POST", body: checked("TranscriptionRequest", options), signal,
    }),
    transcriptions: (assetId, signal) => request(`/assets/${id(assetId)}/transcriptions`, "SpeechAnalysis[]", { signal }),
    transcription: (analysisId, signal) => request(`/transcriptions/${id(analysisId)}`, "SpeechAnalysis", { signal }),
    createNarration: (body, signal) => request("/narrations", "Narration", {
      method: "POST", body: checked("NarrationRequest", body), signal,
    }),
    narration: (narrationId, signal) => request(`/narrations/${id(narrationId)}`, "Narration", { signal }),
    assetUrl,
    exports: (projectId, signal) => request(`/projects/${id(projectId)}/exports`, "Export[]", { signal }),
    createPreview: (projectId, body, signal) => request(`/projects/${id(projectId)}/previews`, "Export", {
      method: "POST", body: checked("PreviewRequest", body), signal,
    }),
    exportRecord: (exportId, signal) => request(`/exports/${id(exportId)}`, "Export", { signal }),
    exportUrl: (exportId, { inline = false } = {}) => `${base}/exports/${id(exportId)}/content${inline ? "?inline=true" : ""}`,
    exportCaptionUrl: (exportId, format) => {
      if (!["ass", "srt"].includes(format)) throw new Error("Choose an ASS or SRT caption file.");
      return `${base}/exports/${id(exportId)}/captions/${format}`;
    },
    jobs: (projectId, signal, { limit, offset, kind, sequenceId } = {}) => {
      const query = new URLSearchParams();
      if (limit != null) query.set("limit", limit);
      if (offset != null) query.set("offset", offset);
      if (kind != null) query.set("kind", kind);
      if (sequenceId != null) query.set("sequence_id", id(sequenceId));
      return request(`/projects/${id(projectId)}/jobs${query.size ? `?${query}` : ""}`, "Job[]", { signal });
    },
    job: (jobId, signal) => request(`/jobs/${id(jobId)}`, "Job", { signal }),
    clipOutput: (jobId, assetId, signal) => request(`/jobs/${id(jobId)}/outputs/${id(assetId)}/options`, "ClipOutput", { signal }),
    changeClipOutput: (jobId, assetId, options, signal) => request(`/jobs/${id(jobId)}/outputs/${id(assetId)}/options`, "ClipOutput", {
      method: "POST", body: checked("ClipOutputOptions", options), signal,
    }),
    playback: (jobId, assetId, revision, signal) => {
      if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("Invalid playback revision.");
      return request(`/jobs/${id(jobId)}/outputs/${id(assetId)}/playback?revision=${revision}`, "PlaybackManifest", { signal });
    },
    preparePlayback: (jobId, assetId, revision, signal) => request(`/jobs/${id(jobId)}/outputs/${id(assetId)}/playback`, "PlaybackManifest", {
      method: "POST", body: checked("PlaybackRequest", { schema_version: 1, revision }), signal,
    }),
    clipReview: (jobId, revision, outputId, signal) => {
      if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("Invalid captured revision.");
      const output = outputId ? `&output_asset_id=${id(outputId)}` : "";
      return request(`/jobs/${id(jobId)}/clip-review?revision=${revision}${output}`, "ClipReview", { signal });
    },
    saveClipReview: (jobId, body, signal) => request(`/jobs/${id(jobId)}/clip-review`, "ClipReview", {
      method: "POST", body: checked("ClipReviewSave", body), signal,
    }),
    editClipReview: (jobId, body, signal) => request(`/jobs/${id(jobId)}/clip-review/sequence`, "ClipReview", {
      method: "POST", body: checked("ClipReviewEdit", body), signal,
    }),
    clipReviewFrames: (jobId, revision, outputId, atUs, signal) => {
      if (!Number.isSafeInteger(revision) || revision < 1 || !Number.isSafeInteger(atUs) || atUs < 0) {
        throw new Error("Choose a time within the saved source.");
      }
      const output = outputId ? `&output_asset_id=${id(outputId)}` : "";
      return request(`/jobs/${id(jobId)}/clip-review/frames?revision=${revision}&at_us=${atUs}${output}`, "ClipReviewFrames", { signal });
    },
    framing: (jobId, assetId, revision, cutId, signal) => {
      if (!Number.isSafeInteger(revision) || revision < 1) throw new Error("Invalid captured revision.");
      return request(`/jobs/${id(jobId)}/outputs/${id(assetId)}/framing?revision=${revision}&cut_id=${id(cutId)}`, "FramingWorkspace", { signal });
    },
    saveFraming: (jobId, assetId, body, signal) => request(`/jobs/${id(jobId)}/outputs/${id(assetId)}/framing`, "FramingWorkspace", {
      method: "POST", body: checked("FramingSave", body), signal,
    }),
    cancelJob: (jobId, signal) => request(`/jobs/${id(jobId)}/cancel`, "Job", { method: "POST", signal }),
    retryJob: (jobId, attemptId, signal) => request(`/jobs/${id(jobId)}/retry`, "Job", {
      method: "POST", body: checked("JobRetryRequest", { schema_version: 1, expected_attempt_id: id(attemptId) }), signal,
    }),
    submitJob: (body, signal) => request("/jobs", "Job", {
      method: "POST", body: checked("JobRequest", { ...body, client_id: body.client_id ?? clientId }), signal,
    }),
    createExport: (projectId, body, signal) => request(`/projects/${id(projectId)}/exports`, "Job", {
      method: "POST", body: checked("RenderRequest", { ...body, client_id: body.client_id ?? clientId }), signal,
    }),
    recoverSubmission: (key, projectId, signal) => request(`/submissions?key=${encodeURIComponent(key)}${projectId ? `&project_id=${id(projectId)}` : ""}`, "Job", { signal }),
    jobUsage: (jobId, signal) => request(`/jobs/${id(jobId)}/usage`, "JobUsage", { signal }),
    jobEvents: (jobId, after = 0, signal) => {
      if (!Number.isSafeInteger(after) || after < 0) throw new Error("Invalid event cursor.");
      return request(`/jobs/${id(jobId)}/events?after=${after}`, "JobEvent[]", { signal });
    },
  };
}
