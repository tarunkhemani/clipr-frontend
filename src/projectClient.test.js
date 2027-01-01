import test from "node:test";
import assert from "node:assert/strict";
import { checked, createProjectClient, ProjectApiError } from "./projectClient.js";

const projectId = "a".repeat(32);
test("the capability contract accepts servers with and without style support", () => {
  const legacy = { projects: true, asset_upload: true };
  assert.deepEqual(checked("VersionedCapabilities", legacy), legacy);
  assert.equal(checked("VersionedCapabilities", { ...legacy, style_clips: true }).style_clips, true);
  assert.deepEqual(checked("VersionedCapabilities", { ...legacy, links_off: ["kick"] }).links_off, ["kick"]);
  assert.throws(() => checked("VersionedCapabilities", { ...legacy, links_off: ["youtube"] }), /contract/);
});

test("draft and creation clients retain revision guards, stable save keys and independent project URLs", async () => {
  const calls = [], saveId = "b".repeat(32);
  const workspace = { project: { id: projectId, name: "Saved draft", kind: "story", current_revision: 2,
    created_at: "2026-11-22T06:00:00Z", updated_at: "2026-11-22T06:01:00Z" },
    draft: { kind: "story", script: "Unfinished script", voice: "jenny" }, draft_revision: 2, save_id: saveId };
  const client = createProjectClient({ base: "https://clipr.example/api/v1", clientId: "browser", fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(url.endsWith("/projects") ? workspace.project : workspace));
  } });
  await client.workspace(projectId);
  await client.saveDraft(projectId, { schema_version: 1, expected_revision: 1, save_id: saveId, name: "Saved draft", draft: workspace.draft });
  await client.create({ name: "Saved draft", kind: "story" }, undefined, "project-key");
  assert.equal(calls[0].url, `https://clipr.example/api/v1/projects/${projectId}/draft`);
  assert.equal(calls[1].options.method, "PUT");
  assert.equal(JSON.parse(calls[1].options.body).save_id, saveId);
  assert.equal(calls[2].options.headers["idempotency-key"], "project-key");
  assert.throws(() => checked("DraftSave", { expected_revision: 1, save_id: saveId, name: "A", draft: { kind: "story", script: "x".repeat(20001) } }), /contract/);
  assert.throws(() => checked("ProjectWorkspace", { ...workspace, draft: { kind: "story", voice: "unknown" } }), /contract/);
});
test("retention client exposes file expiry while keeping metadata and reimport guidance", async () => {
  const assetId = "b".repeat(32), calls = [];
  const status = { enabled: true, grace_seconds: 86400, interval_seconds: 60, batch_size: 50,
    scheduled_objects: 1, deleting_objects: 0, expired_objects: 1, active_downloads: 0 };
  const lifecycle = { asset_id: assetId, state: "expired", availability: "expired",
    expires_at: "2026-11-21T12:00:00Z", expired_at: "2026-11-21T12:00:01Z" };
  const client = createProjectClient({ fetchImpl: async url => {
    calls.push(url);
    return new Response(JSON.stringify(url.endsWith(`/assets/${assetId}/retention`) ? lifecycle : status));
  } });
  assert.deepEqual(await client.retention(), status);
  assert.deepEqual(await client.assetRetention(assetId), lifecycle);
  assert.deepEqual(calls, ["/api/v1/retention", `/api/v1/assets/${assetId}/retention`]);
  assert.throws(() => client.assetRetention("../source"), /identifier/);
  assert.throws(() => checked("AssetLifecycle", { ...lifecycle, state: "missing" }), /contract/);
});

test("expired-file responses retain HTTP 410 and structured recovery information", async () => {
  const body = { error: { code: "asset_expired", stage: "storage", message: "This file has expired. Reimport the media.",
    retryable: false, trace_id: "retention-review" } };
  const client = createProjectClient({ fetchImpl: async () => new Response(JSON.stringify(body), { status: 410 }) });
  await assert.rejects(client.asset(projectId), error => error instanceof ProjectApiError
    && error.status === 410 && error.code === "asset_expired" && error.message.includes("Reimport"));
});

test("public retry sends the failed attempt identity and validates the waiting contract", async () => {
  const attemptId = "b".repeat(32), calls = [];
  const result = { schema_version: 1, id: projectId, project_id: projectId, revision: 2, kind: "analysis", client_id: "local",
    idempotency_key: "saved", input_hash: "0".repeat(64), state: "queued", created_at: "2026-11-21T12:00:00Z", updated_at: "2026-11-21T12:01:00Z",
    retry_policy: { max_attempts: 3, base_delay_us: 1000000, max_delay_us: 30000000, max_model_repairs: 1, synchronous_timeout_us: 180000000 },
    stages: [{ name: "transcription", input_hash: "1".repeat(64), state: "waiting_retry", model_repair_count: 0,
      retry_at: "2026-11-21T12:01:10Z", attempts: [{ id: attemptId, number: 1, state: "failed", started_at: "2026-11-21T12:00:00Z",
        retry_reason: "manual", retry_scheduled_at: "2026-11-21T12:01:00Z" }] }] };
  const client = createProjectClient({ clientId: "local", fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(result), { status: 202 });
  } });
  assert.deepEqual(await client.retryJob(projectId, attemptId), result);
  assert.equal(calls[0].url, `/api/v1/jobs/${projectId}/retry`);
  assert.equal(calls[0].options.method, "POST");
  assert.deepEqual(JSON.parse(calls[0].options.body), { schema_version: 1, expected_attempt_id: attemptId });
  assert.throws(() => client.retryJob(projectId, "bad"), /identifier/);
  assert.throws(() => checked("RetryPolicy", { ...result.retry_policy, max_model_repairs: 3 }), /contract/);
});
test("preview client preserves draft/exact labels, final settings and immutable revision identity", async () => {
  const sequenceId = "b".repeat(32), previewId = "c".repeat(32);
  const exportSpec = { width: 720, height: 1280, duration_us: 800003,
    frame_rate: { numerator: 30000, denominator: 1001 } };
  let mode = "draft";
  const calls = [];
  const result = () => ({ id: previewId, project_id: projectId, revision: 2, sequence_id: sequenceId,
    asset_id: "d".repeat(32), kind: "preview", renderer_version: "ass-original-export-v4",
    preset_version: "revision-preview-v1", input_hash: "0".repeat(64), created_at: "2026-11-21T06:00:00Z",
    preview_mode: mode, preview_label: mode === "draft" ? "Draft preview (reduced resolution)" : "Exact render preview",
    export_spec: exportSpec, render_spec: mode === "draft" ? { ...exportSpec, width: 360, height: 640 } : exportSpec });
  const client = createProjectClient({ fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(result()), { status: 201 });
  } });
  for (mode of ["draft", "exact"]) {
    const body = { revision: 2, sequence_id: sequenceId, mode, export_spec: exportSpec };
    assert.deepEqual(await client.createPreview(projectId, body), result());
    assert.equal(calls.at(-1).url, `/api/v1/projects/${projectId}/previews`);
    assert.deepEqual(JSON.parse(calls.at(-1).options.body), body);
  }
  assert.deepEqual(await client.exportRecord(previewId), result());
  assert.equal(client.exportUrl(previewId), `/api/v1/exports/${previewId}/content`);
  assert.throws(() => client.createPreview(projectId, { revision: 2, sequence_id: sequenceId, mode: "guess" }));
  assert.throws(() => client.exportUrl("../source"));
});

test("preview admission errors retain a usable retry result", async () => {
  const client = createProjectClient({ fetchImpl: async () => new Response(JSON.stringify({
    schema_version: 1, error: { code: "preview_busy", stage: "storage", message: "Retry after the current preview finishes.",
      retryable: true, trace_id: "preview-fixture" }, current_revision: null }), { status: 429 }) });
  await assert.rejects(client.createPreview(projectId, { revision: 2, sequence_id: "b".repeat(32) }),
    error => error instanceof ProjectApiError && error.code === "preview_busy" && error.status === 429 && error.retryable);
});

test("saved framing retains display rectangles, item-relative time and backward-compatible items", () => {
  const base = { id: "b".repeat(32), asset_id: projectId, source: { start_us: 3000000, end_us: 5000000 },
    timeline: { start_us: 0, end_us: 2000000 } };
  assert.deepEqual(checked("SequenceItem", base), base);
  for (const framing of ["fit", "fill", "manual"]) {
    const item = { ...base, framing, ...(framing === "manual" ? { crop: [
      { time_us: 100003, x: .1, y: .2, width: .4, height: .5 },
      { time_us: 900007, x: .2, y: .1, width: .6, height: .7 },
    ] } : {}) };
    assert.deepEqual(checked("SequenceItem", item), item);
  }
  assert.throws(() => checked("SequenceItem", { ...base, framing: "guess" }));
  const legacyLarge = { ...base, crop: Array.from({ length: 65 }, (_, i) => ({
    time_us: i * 1000, x: 0, y: 0, width: 1, height: 1,
  })) };
  assert.deepEqual(checked("SequenceItem", legacyLarge), legacyLarge);
  assert.throws(() => checked("SequenceItem", { ...base, crop: [
    { time_us: .5, x: 0, y: 0, width: 1, height: 1 },
  ] }));
});
test("export specifications retain integer time, rational rates and supported encoding settings", () => {
  const spec = { duration_us: 1173469, width: 96, height: 64, frame_rate: { numerator: 30000, denominator: 1001 },
    sample_rate: 48000, channels: 2, video_codec: "h264", pixel_format: "yuv420p", audio_codec: "aac" };
  assert.deepEqual(checked("ExportSpec", spec), spec);
  for (const change of [{ duration_us: 1.173469 }, { width: 97 }, { channels: true }, { channels: 3 },
    { sample_rate: 16000 }, { pixel_format: "rgb24" }]) {
    assert.throws(() => checked("ExportSpec", { ...spec, ...change }), /Invalid ExportSpec/);
  }
  assert.equal(checked("StreamMetadata", { index: 0, kind: "video", pixel_format: "yuv420p" }).pixel_format, "yuv420p");
  assert.deepEqual(checked("StreamMetadata", { index: 0, kind: "video" }), { index: 0, kind: "video" });
});
test("clip edits accept a known caption look and leave earlier styles alone", () => {
  const edit = { schema_version: 1, revision: 1, expected_revision: 2, output_asset_id: null, interval: { start_us: 0, end_us: 1 } };
  assert.equal(checked("ClipReviewEdit", { ...edit, caption_look: "big-yellow" }).caption_look, "big-yellow");
  assert.throws(() => checked("ClipReviewEdit", { ...edit, caption_look: "comic" }), /Invalid ClipReviewEdit/);
  assert.ok(!("look" in checked("CaptionStyle", { size: 72 })));
});
test("caption style rejects unbounded font allocation and retains layout controls", () => {
  const style = { size: 72, margin_top: 160, position: "top", background_opacity: .5, words_per_cue: 3 };
  assert.deepEqual(checked("CaptionStyle", style), style);
  assert.throws(() => checked("CaptionStyle", { ...style, size: 50000 }), /Invalid CaptionStyle/);
  assert.throws(() => checked("CaptionStyle", { ...style, background_opacity: 2 }), /Invalid CaptionStyle/);
});
const project = { schema_version: 1, id: projectId, name: "Review", kind: "clips", content_profile: "dialogue",
  language: "en", current_revision: 2, created_at: "2026-11-15T12:00:00Z", updated_at: "2026-11-15T12:00:00Z", archived: false };

test("project client consumes the generated v1 response contract", async () => {
  const client = createProjectClient({ fetchImpl: async url => {
    assert.equal(url, `/api/v1/projects/${projectId}`);
    return new Response(JSON.stringify(project));
  } });
  assert.deepEqual(await client.get(projectId), project);
});

test("YouTube import uses the checked endpoint and retains useful failures", async () => {
  const client = createProjectClient({ fetchImpl: async (url, options) => {
    assert.equal(url, "/api/v1/assets/youtube");
    assert.deepEqual(JSON.parse(options.body), { url: "https://youtu.be/AbCdEfGhI_1" });
    return new Response(JSON.stringify({ schema_version: 1, current_revision: null,
      error: { code: "unsupported_live_video", message: "Live streams are unsupported.", stage: "storage", retryable: false, trace_id: "test" },
    }), { status: 422 });
  } });
  await assert.rejects(client.importYouTube("https://youtu.be/AbCdEfGhI_1"), error => error.code === "unsupported_live_video");
  assert.throws(() => client.importYouTube(""), /Invalid YouTubeImport/);
});

test("device video uploads report progress, preserve server errors and support cancellation", async t => {
  const previous = globalThis.XMLHttpRequest;
  let sent;
  globalThis.XMLHttpRequest = class {
    upload = {};
    headers = {};
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(key, value) { this.headers[key] = value; }
    send(body) { this.body = body; sent = this; }
    abort() { this.onabort(); }
  };
  t.after(() => { if (previous) globalThis.XMLHttpRequest = previous; else delete globalThis.XMLHttpRequest; });
  const client = createProjectClient({ clientId: "device-test" });
  const progress = [];
  const file = new File(["video"], "original.mp4", { type: "video/mp4" });
  const report = (sentBytes, totalBytes) => progress.push([sentBytes, totalBytes]);
  const upload = client.upload(file, undefined, undefined, report, true);
  assert.equal(sent.url, "/api/v1/assets/clip-source");
  assert.equal(sent.body.get("file").name, "original.mp4");
  assert.equal(sent.headers["x-clipr-client-id"], "device-test");
  sent.upload.onprogress({ lengthComputable: true, loaded: 4, total: 12 });
  sent.upload.onload({ lengthComputable: true, loaded: 12, total: 12 });
  assert.deepEqual(progress, [[4, 12], [12, 12]]);
  sent.status = 413;
  sent.responseText = JSON.stringify({ error: { code: "import_too_large", message: "Too large", stage: "import", retryable: false, trace_id: "file-test" } });
  sent.onload();
  await assert.rejects(upload, error => error instanceof ProjectApiError && error.status === 413 && error.code === "import_too_large");

  const controller = new AbortController();
  const replacement = client.upload(file, controller.signal, projectId, report, true);
  assert.equal(sent.url, `/api/v1/jobs/${projectId}/source-upload`);
  controller.abort();
  await assert.rejects(replacement, { name: "AbortError" });
});

test("proxy client rejects malformed timing and preserves busy errors", async () => {
  const client = createProjectClient({ fetchImpl: async (url, options) => {
    assert.equal(url, `/api/v1/assets/${projectId}/proxies`);
    assert.deepEqual(JSON.parse(options.body), { width: 128, height: 128 });
    return new Response(JSON.stringify({ schema_version: 1, current_revision: null,
      error: { code: "normalization_busy", message: "Retry after the current proxy finishes.", stage: "storage", retryable: false, trace_id: "test" },
    }), { status: 429 });
  } });
  await assert.rejects(client.createProxy(projectId, { width: 128, height: 128 }), error => error.code === "normalization_busy");
  assert.throws(() => client.createProxy(projectId, { width: 0 }), /Invalid ProxySpec/);
  assert.throws(() => checked("FrameMap", { source_pts: [NaN], proxy_source_frames: [0] }), /Invalid FrameMap/);
});

test("speech client preserves analysis outcomes and validates request and source timing", async () => {
  const result = { id: projectId, source_asset_id: projectId, source_interval: { start_us: 0, end_us: 1000000 },
    provider: "offline", model: "fixture", adapter_version: "fixture-v1", input_hash: "0".repeat(64),
    request: {}, outcome: "failed", transcript: null, created_at: project.created_at,
    error: { code: "transcription_bounds", stage: "transcription", message: "Timing exceeds source.", retryable: false, trace_id: "test" } };
  const calls = [];
  const client = createProjectClient({ fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(url.endsWith("/transcriptions") && options.method === "GET" ? [result] : result));
  } });
  assert.equal((await client.transcribe(projectId)).outcome, "failed");
  assert.deepEqual(await client.transcriptions(projectId), [result]);
  assert.deepEqual(await client.transcription(projectId), result);
  assert.equal(calls[0].url, `/api/v1/assets/${projectId}/transcriptions`);
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[2].url, `/api/v1/transcriptions/${projectId}`);
  assert.throws(() => client.transcribe(projectId, { language: "../en" }), /Invalid TranscriptionRequest/);
  assert.throws(() => checked("SpeechAnalysis", { ...result, source_interval: { start_us: 0.5, end_us: 1 } }));
});

test("chunked speech exposes partial coverage and individually readable chunk IDs", async () => {
  const partial = { id: projectId, source_asset_id: projectId, source_interval: { start_us: 0, end_us: 6000000 },
    provider: "offline", model: "fixture", adapter_version: "fixture-v1", input_hash: "0".repeat(64),
    request: {}, outcome: "partial", transcript: null, created_at: project.created_at,
    chunk_analysis_ids: ["a".repeat(32), "b".repeat(32)],
    coverage: { covered_intervals: [{ start_us: 0, end_us: 3000000 }],
      gaps: [{ interval: { start_us: 3000000, end_us: 6000000 }, reason: "untranscribed" }] },
    error: { code: "transcription_coverage_incomplete", stage: "transcription", message: "Review gaps.", retryable: true, trace_id: "test" } };
  const client = createProjectClient({ fetchImpl: async () => new Response(JSON.stringify(partial)) });
  assert.deepEqual(await client.transcribe(projectId), partial);
  assert.equal((await client.transcription(projectId)).coverage.gaps[0].reason, "untranscribed");
  assert.throws(() => checked("SpeechAnalysis", { ...partial, chunk_analysis_ids: ["../raw"] }));
  assert.throws(() => checked("SpeechAnalysis", { ...partial, coverage: { covered_intervals: [],
    gaps: [{ interval: { start_us: 0.5, end_us: 1 }, reason: "invented" }] } }));
});

test("narration client preserves approved text, IDs and explicit phrase timing", async () => {
  const body = { text: "Go, go!", script: [{ id: "a".repeat(32), text: "Go," }, { id: "b".repeat(32), text: "go!" }] };
  const result = { id: projectId, request: body, provider: "offline", adapter_version: "v1", input_hash: "0".repeat(64),
    outcome: "coarse", audio_asset_id: "c".repeat(32), raw_timing_asset_id: "d".repeat(32), duration_us: 2000000,
    alignment: { timing_granularity: "segment", words: [], phrases: [{ script_word_ids: body.script.map(w => w.id),
      text: body.text, source: { start_us: 100000, end_us: 1200000 } }] }, created_at: project.created_at };
  const calls = [];
  const client = createProjectClient({ fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(result));
  } });
  assert.deepEqual(await client.createNarration(body), result);
  assert.deepEqual(await client.narration(projectId), result);
  assert.equal(calls[0].url, "/api/v1/narrations");
  assert.equal(JSON.parse(calls[0].options.body).text, body.text);
  assert.throws(() => client.createNarration({ ...body, voice: "unknown" }));
  assert.throws(() => checked("Narration", { ...result, alignment: { ...result.alignment, timing_granularity: "guessed" } }));
});

test("schema rejects seconds-as-floats, wrong versions and missing revision identity", () => {
  assert.throws(() => checked("Project", { ...project, current_revision: undefined }));
  assert.throws(() => checked("Project", { ...project, schema_version: 2 }));
  assert.throws(() => checked("Interval", { start_us: 0.1, end_us: 4 }));
  assert.throws(() => checked("Interval", { start_us: 0, end_us: 2 ** 53 }));
  assert.throws(() => checked("Asset", { id: projectId, storage_key: "secret" }));
});

test("stale-save error exposes revision and preserves the unsaved snapshot", async () => {
  const body = { expected_revision: 1, snapshot: { schema_version: 1, asset_ids: [] } };
  const original = structuredClone(body);
  const client = createProjectClient({ fetchImpl: async () => new Response(JSON.stringify({ schema_version: 1,
    error: { code: "revision_conflict", message: "Reload newer edits", stage: "storage", retryable: false, trace_id: "example" },
    current_revision: 2 }), { status: 409 }) });
  await assert.rejects(client.save(projectId, body), error => error instanceof ProjectApiError && error.currentRevision === 2);
  assert.deepEqual(body, original);
});

test("client refuses path fragments and malformed server responses", async () => {
  const client = createProjectClient({ fetchImpl: async () => new Response("<html>proxy error</html>", { status: 502 }) });
  assert.throws(() => client.assetUrl("../secret"));
  await assert.rejects(client.get(projectId), /HTTP 502/);
});

test("job contract represents partial, failure and no-candidates outcomes", () => {
  const base = { schema_version: 1, id: projectId, project_id: projectId, revision: 1, kind: "analysis",
    idempotency_key: "test", input_hash: "0".repeat(64), created_at: project.created_at, updated_at: project.updated_at };
  const error = { code: "render_failed", message: "Try again", stage: "render", retryable: true, trace_id: "example" };
  const outcomes = [
    { state: "partial", artifact_ids: [projectId], errors: [error] },
    { state: "failed", artifact_ids: [], errors: [error] },
    { state: "completed", outcome: "no_candidates", artifact_ids: [], errors: [] },
  ];
  for (const outcome of outcomes) assert.equal(checked("Job", { ...base, ...outcome }).state, outcome.state);
});

test("durable job client preserves attempts and resumes ordered events", async () => {
  const sequenceId = "b".repeat(32), workerId = "c".repeat(32), attemptId = "d".repeat(32);
  const body = { project_id: projectId, revision: 2, kind: "preview", sequence_id: sequenceId,
    idempotency_key: "recover-lost-response", preview_mode: "exact" };
  const job = { ...body, id: projectId, input_hash: "0".repeat(64), state: "running",
    stages: [{ name: "render", input_hash: "1".repeat(64), state: "running", progress: 0,
      attempts: [{ id: attemptId, number: 2, state: "running", worker_id: workerId,
        started_at: project.created_at, heartbeat_at: project.updated_at, lease_expires_at: project.updated_at }] }],
    created_at: project.created_at, updated_at: project.updated_at };
  const event = { id: 7, job_id: projectId, stage: "render", attempt_id: attemptId, kind: "claimed",
    created_at: project.created_at, message: "Processing stage started." };
  const calls = [];
  const client = createProjectClient({ fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(url.includes("/events") ? [event] : job), { status: options.method === "POST" ? 202 : 200 });
  } });
  assert.deepEqual(await client.submitJob(body), job);
  assert.equal((await client.job(projectId)).stages[0].attempts[0].worker_id, workerId);
  assert.deepEqual(await client.jobEvents(projectId, 6), [event]);
  assert.equal(calls.at(-1).url, `/api/v1/jobs/${projectId}/events?after=6`);
  assert.deepEqual(JSON.parse(calls[0].options.body), { ...body, client_id: calls[0].options.headers["x-clipr-client-id"] });
  const originalCount = calls.length;
  for (const cursor of [-1, .5, 2 ** 53]) assert.throws(() => client.jobEvents(projectId, cursor));
  assert.equal(calls.length, originalCount);
  assert.throws(() => checked("JobEvent", { ...event, worker_secret: "unknown field" }));
});

test("changed submission conflict preserves the requested immutable export", async () => {
  const body = { revision: 2, sequence_id: "b".repeat(32), idempotency_key: "same-submission" };
  const before = structuredClone(body);
  const client = createProjectClient({ fetchImpl: async () => new Response(JSON.stringify({ schema_version: 1,
    error: { code: "idempotency_conflict", stage: "storage", message: "This key identifies different inputs.",
      retryable: false, trace_id: "conflict" } }), { status: 409 }) });
  await assert.rejects(client.createExport(projectId, body), error => error instanceof ProjectApiError && error.code === "idempotency_conflict");
  assert.deepEqual(body, before);
});

test("checked submission recovery and usage keep client scope and unknown pricing", async () => {
  const clientId = "persistent-browser";
  const job = { schema_version: 1, id: projectId, project_id: projectId, revision: 2, kind: "analysis",
    client_id: clientId, idempotency_key: "accepted:key", input_hash: "0".repeat(64), state: "queued",
    created_at: project.created_at, updated_at: project.updated_at };
  const usage = { schema_version: 1, job_id: projectId, currency: "USD", cost_complete: false,
    known_cost_microunits: 0, held_cost_microunits: 100, calls: [{ schema_version: 1, id: "1".repeat(32),
      job_id: projectId, attempt_id: "2".repeat(32), stage: "narration", provider: "edge-tts", model: "guy",
      outcome: "unknown", started_at: project.created_at, usage: null }] };
  const calls = [];
  const client = createProjectClient({ clientId, fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(url.includes("/usage") ? usage : job), { status: 200 });
  } });
  assert.deepEqual(await client.recoverSubmission("accepted:key", projectId), job);
  assert.equal(calls[0].url, `/api/v1/submissions?key=accepted%3Akey&project_id=${projectId}`);
  assert.equal(calls[0].options.headers["x-clipr-client-id"], clientId);
  assert.deepEqual(await client.jobUsage(projectId), usage);
  assert.throws(() => checked("JobUsage", { ...usage, known_cost_microunits: -1 }));
});

test("resource client separates measured work from reservation estimates", async () => {
  const execution = { schema_version: 1, id: projectId, job_id: projectId, operation: "export", state: "active",
    waiting_for: "render", started_at: project.created_at, deadline_at: project.updated_at,
    timeout_seconds: 1800, max_generated_bytes: 2147483648, generated_bytes: 1234, peak_generated_bytes: 2000,
    max_provider_calls: 256, provider_call_count: 0, currency: "USD", cost_complete: false };
  const resources = { schema_version: 1, active_renders: 1, active_provider_calls: 0, active_imports: 0,
    waiting_jobs: 1, stored_media_bytes: 4321, active_executions: [execution] };
  const calls = [];
  const client = createProjectClient({ fetchImpl: async url => {
    calls.push(url);
    return new Response(JSON.stringify(url.endsWith("/resources") ? resources : execution));
  } });
  assert.deepEqual(await client.resources(), resources);
  assert.deepEqual(await client.executionUsage(projectId), execution);
  assert.equal(calls[0], "/api/v1/resources");
  assert.equal(calls[1], `/api/v1/executions/${projectId}`);
  assert.throws(() => client.executionUsage("../source"));
  assert.throws(() => checked("ResourceStatus", { ...resources, active_renders: -1 }));
  assert.throws(() => checked("ExecutionUsage", { ...execution, generated_bytes: 2 ** 53 }));
});

test("job waiting and resumed events preserve captured revision and attempt", () => {
  const job = { schema_version: 1, id: projectId, project_id: projectId, revision: 2, kind: "analysis",
    idempotency_key: "waiting", input_hash: "0".repeat(64), state: "running", waiting_for: "provider",
    created_at: project.created_at, updated_at: project.updated_at };
  assert.equal(checked("Job", job).waiting_for, "provider");
  for (const kind of ["waiting", "resumed"]) {
    const event = { schema_version: 1, id: 1, job_id: projectId, attempt_id: "a".repeat(32), stage: "transcription",
      kind, created_at: project.created_at, message: "Execution capacity changed." };
    assert.equal(checked("JobEvent", event).attempt_id, event.attempt_id);
  }
  assert.throws(() => checked("Job", { ...job, waiting_for: "unknown" }));
});

test("checked cancellation preserves revision, stop request and ordered terminal event", async () => {
  const job = { id: projectId, project_id: projectId, revision: 2, kind: "analysis", idempotency_key: "cancel-saved-job",
    input_hash: "0".repeat(64), state: "running", cancel_requested_at: "2026-11-21T10:00:00Z",
    created_at: project.created_at, updated_at: "2026-11-21T10:00:00Z" };
  const event = { id: 9, job_id: projectId, kind: "cancelled", created_at: job.updated_at, message: "Processing cancelled." };
  const calls = [];
  const client = createProjectClient({ fetchImpl: async (url, options) => {
    calls.push({ url, options });
    return new Response(JSON.stringify(url.includes("/events") ? [event] : job), { status: options.method === "POST" ? 202 : 200 });
  } });
  assert.deepEqual(await client.cancelJob(projectId), job);
  assert.equal(calls[0].url, `/api/v1/jobs/${projectId}/cancel`);
  assert.equal(calls[0].options.method, "POST");
  assert.equal(calls[0].options.body, undefined);
  assert.deepEqual(await client.jobEvents(projectId, 8), [event]);
  assert.equal(checked("JobEvent", { ...event, kind: "cancel_requested" }).kind, "cancel_requested");
  assert.throws(() => client.cancelJob("../job"));
  assert.throws(() => checked("Job", { ...job, cancel_requested_at: "invalid date" }));
});
