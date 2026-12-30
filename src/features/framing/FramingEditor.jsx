import { useEffect, useId, useRef, useState } from "react";
import { onReturn, retryDelay, worthRetrying } from "../../connection.js";
import { createFramingClient, cropFromControls, cropZoom, fillAperture, framingChoices, minimumCropZoom, sourcePanelHeight, validateFramingExport } from "../../framingClient.js";
import { formatTime } from "../../playbackTiming.js";
import { boundedRead } from "../../readClient.js";
import "../../ui/framing.css";

const autoOverride = { mode: "automatic", crop: [], regions: [], subject_id: null };
const itemAt = (sequence, time) => sequence.items.find(item => item.timeline.start_us <= time && time < item.timeline.end_us) || sequence.items.at(-1);
const clampTime = (time, sequence) => Math.max(0, Math.min(sequence.duration_us - 1, Math.round(time)));

function cropAt(keys, time) {
  let left = keys[0];
  for (const right of keys.slice(1)) {
    if (time < right.time_us) {
      const progress = Math.max(0, (time - left.time_us) / (right.time_us - left.time_us));
      return Object.fromEntries(["x", "y", "width", "height"].map(field => [field, left[field] + progress * (right[field] - left[field])]));
    }
    left = right;
  }
  return left;
}

function RegionMark({ region, duration, onChange, onRemove, index }) {
  const id = useId();
  return <fieldset className="framing-mark"><legend>Protected region {index + 1}</legend>
    <div className="framing-fields">
      {[['start_us', 'From (shot seconds)'], ['end_us', 'Until (shot seconds)']].map(([field, label]) =>
        <label key={field} htmlFor={`${id}-${field}`}>{label}<input id={`${id}-${field}`} type="number" min={0} max={duration / 1_000_000}
          step="0.001" required value={region.timeline[field] / 1_000_000}
          onChange={event => onChange({ ...region, timeline: { ...region.timeline, [field]: Math.round(Number(event.target.value) * 1_000_000) } })} /></label>)}
      {[["x", "Region left (%)"], ["y", "Region top (%)"], ["width", "Region width (%)"], ["height", "Region height (%)"]].map(([field, label]) =>
        <label key={field} htmlFor={`${id}-${field}`}>{label}<input id={`${id}-${field}`} type="number" min={field === "width" || field === "height" ? .1 : 0} max={100} step="0.1" required
          value={Number((region.box[field] * 100).toFixed(3))} onChange={event => onChange({ ...region, box: { ...region.box, [field]: Number(event.target.value) / 100 } })} /></label>)}
    </div><button type="button" onClick={onRemove}>Remove region {index + 1}</button>
  </fieldset>;
}

export function FramingEditor({ identity, initialTimeUs = 0, onSaved }) {
  const client = useRef(null), request = useRef(null), portrait = useRef(null), original = useRef(null), canvas = useRef(null), downloadLink = useRef(null);
  if (!client.current) client.current = createFramingClient();
  const [workspace, setWorkspace] = useState(null), [media, setMedia] = useState({}), [selectedId, setSelectedId] = useState("");
  const [drafts, setDrafts] = useState({}), [keyTime, setKeyTime] = useState(0), [timeUs, setTimeUs] = useState(initialTimeUs);
  const [busy, setBusy] = useState("Opening framing…"), [error, setError] = useState(""), [notice, setNotice] = useState("");
  const [version, setVersion] = useState(0), [pending, setPending] = useState(false), [playing, setPlaying] = useState(false);
  const [exportJob, setExportJob] = useState(null), [pollVersion, setPollVersion] = useState(0), [exportError, setExportError] = useState("");
  const time = useRef(initialTimeUs), current = useRef(null), wantedPlay = useRef(false), mounted = useRef(true);
  const id = useId();
  const item = workspace?.sequence.items.find(item => item.id === selectedId) || workspace?.sequence.items[0];
  const override = item ? drafts[item.id] ?? item.framing_override ?? autoOverride : autoOverride;
  const keys = override.crop || [], key = keys.find(key => key.time_us === keyTime) || keys[0];
  const dirty = item && JSON.stringify(override) !== JSON.stringify(item.framing_override || autoOverride);
  current.current = { workspace, item, override, dirty };

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; request.current?.abort(); portrait.current?.pause(); original.current?.pause(); };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    request.current = controller; setBusy("Opening framing…"); setError("");
    boundedRead(async signal => {
      const value = await client.current.open(identity, signal);
      const sourceUrl = await client.current.media(value.source_asset.id, signal);
      const result = value.saved ? (value.preview ? { record: value.preview, url: await client.current.media(value.preview.asset_id, signal) }
        : await client.current.preview(value, signal)) : { url: await client.current.media(identity.assetId, signal) };
      return { value, sourceUrl, result };
    }, controller, 180000, "Opening framing timed out. Retry the saved clip.").then(({ value, sourceUrl, result }) => {
      if (!mounted.current || controller.signal.aborted) return;
      time.current = clampTime(time.current, value.sequence); setTimeUs(time.current);
      setWorkspace(value); setMedia({ sourceUrl, portraitUrl: result.url, revision: value.saved ? value.edit_revision : value.job_revision });
      setSelectedId(selected => value.sequence.items.some(item => item.id === selected) ? selected : itemAt(value.sequence, time.current).id);
      setExportJob(value.export_job); setPending(Boolean(client.current.pending(identity))); setBusy("");
    }).catch(error => { if (mounted.current && error.name !== "AbortError") { setError(error.message); setBusy(""); } })
      .finally(() => { if (request.current === controller) request.current = null; });
    return () => controller.abort();
  }, [identity.jobId, identity.assetId, identity.cutId, version]);

  function synchronize(value, force = false) {
    const state = current.current, source = original.current, output = portrait.current;
    if (!state.workspace || !source || !output) return;
    const selected = itemAt(state.workspace.sequence, value);
    const target = (selected.source.start_us + value - selected.timeline.start_us) / 1_000_000;
    if (source.readyState >= 1 && (force || output.paused || Math.abs(source.currentTime - target) > .06)) source.currentTime = target;
    source.playbackRate = output.playbackRate;
    if (!output.paused && source.paused) source.play().catch(() => {});
    if (output.paused && !source.paused) source.pause();
  }

  function drawGuide() {
    const state = current.current, target = canvas.current, source = original.current;
    if (!target || !source || source.readyState < 2 || !state.workspace) return;
    const context = target.getContext("2d"), sequence = state.workspace.sequence;
    const active = itemAt(sequence, time.current);
    target.width = 360; target.height = Math.round(360 * sequence.height / sequence.width);
    context.fillStyle = "#000"; context.fillRect(0, 0, target.width, target.height);
    const pictureHeight = Math.round(target.height * sourcePanelHeight(sequence) / sequence.height);
    const output = portrait.current;
    if (sequence.arcade_loop && output?.readyState >= 2) {
      const split = Math.round(output.videoHeight * pictureHeight / target.height);
      context.drawImage(output, 0, split, output.videoWidth, output.videoHeight - split,
        0, pictureHeight, target.width, target.height - pictureHeight);
    }
    let crop, panels = active.panels, mode = active.framing;
    if (state.dirty && active.id === state.item?.id) {
      const edit = state.override;
      mode = edit.mode;
      if (mode === "manual") crop = cropAt(edit.crop, Math.max(0, time.current - active.timeline.start_us));
      if (mode === "subject") {
        const subject = state.workspace.subjects.find(subject => subject.item_id === active.id && subject.subject_id === edit.subject_id);
        if (subject) crop = cropFromControls({ horizontal: (subject.box.x + subject.box.width / 2) * 100, zoom: 1 }, state.workspace.source_asset.metadata, sequence);
      }
      if (mode === "region" && edit.regions.length) {
        const box = edit.regions[0].box;
        crop = cropFromControls({ horizontal: (box.x + box.width / 2) * 100, zoom: 1 }, state.workspace.source_asset.metadata, sequence);
      }
      if (mode !== "both" && mode !== "automatic") panels = null;
    }
    if (!crop && mode === "manual" && active.crop.length) crop = cropAt(active.crop, time.current - active.timeline.start_us);
    function draw(rect, destination) {
      const sw = source.videoWidth * rect.width, sh = source.videoHeight * rect.height;
      const box = { x: destination.x * target.width, y: destination.y * pictureHeight,
        width: destination.width * target.width, height: destination.height * pictureHeight };
      const scale = Math.min(box.width / sw, box.height / sh);
      context.drawImage(source, rect.x * source.videoWidth, rect.y * source.videoHeight, sw, sh,
        box.x + (box.width - sw * scale) / 2, box.y + (box.height - sh * scale) / 2, sw * scale, sh * scale);
    }
    if (panels?.length && ["panels", "both", "automatic"].includes(mode)) panels.forEach(panel => draw(panel.crop, panel.destination));
    else draw(crop || (mode === "fill" ? cropFromControls({}, state.workspace.source_asset.metadata, sequence) :
      { x: 0, y: 0, width: 1, height: 1 }), { x: 0, y: 0, width: 1, height: 1 });
  }

  useEffect(() => {
    const output = portrait.current, source = original.current;
    if (!output || !source || !workspace) return;
    let frame, animation, disposed = false, initializing = true;
    const expectedUrl = new URL(media.portraitUrl, globalThis.location.href).href;
    function update(seconds = output.currentTime) {
      if (initializing || output.currentSrc !== expectedUrl || output.readyState < 1) return;
      time.current = clampTime(seconds * 1_000_000, current.current.workspace.sequence);
      setTimeUs(time.current); synchronize(time.current); drawGuide();
    }
    function tick(now, metadata) {
      if (disposed) return;
      update(metadata.mediaTime);
      if (!output.paused) frame = output.requestVideoFrameCallback(tick);
    }
    function fallback() { if (!disposed) { update(); if (!output.paused) animation = requestAnimationFrame(fallback); } }
    function stop() { if (frame !== undefined) output.cancelVideoFrameCallback?.(frame); if (animation !== undefined) cancelAnimationFrame(animation); }
    function start() { stop(); setPlaying(true); synchronize(Math.round(output.currentTime * 1_000_000), true);
      if (output.requestVideoFrameCallback) frame = output.requestVideoFrameCallback(tick); else animation = requestAnimationFrame(fallback); }
    function pause() { stop(); setPlaying(false); source.pause(); update(); }
    function loaded() { if (output.currentSrc !== expectedUrl) return; output.currentTime = time.current / 1_000_000; initializing = false;
      synchronize(time.current, true); if (wantedPlay.current) output.play().catch(() => setNotice("Press play to continue.")); }
    function sourceLoaded() { synchronize(time.current, true); drawGuide(); }
    function seeked() { update(); synchronize(time.current, true); }
    function onTime() { update(); }
    output.addEventListener("loadedmetadata", loaded); source.addEventListener("loadedmetadata", sourceLoaded);
    source.addEventListener("seeked", drawGuide); output.addEventListener("play", start); output.addEventListener("pause", pause);
    output.addEventListener("seeked", seeked); output.addEventListener("timeupdate", onTime); output.addEventListener("ended", pause);
    if (output.readyState >= 1) loaded();
    return () => { disposed = true; stop(); output.removeEventListener("loadedmetadata", loaded); source.removeEventListener("loadedmetadata", sourceLoaded);
      source.removeEventListener("seeked", drawGuide); output.removeEventListener("play", start); output.removeEventListener("pause", pause);
      output.removeEventListener("seeked", seeked); output.removeEventListener("timeupdate", onTime); output.removeEventListener("ended", pause); };
  }, [media.portraitUrl, media.sourceUrl, workspace?.sequence.id]);
  useEffect(() => { drawGuide(); }, [drafts, selectedId, keyTime]);

  useEffect(() => {
    if (!workspace || !exportJob || !["queued", "running"].includes(exportJob.state)) return;
    const controller = new AbortController(); let timer, failures = 0;
    async function poll() {
      clearTimeout(timer);
      try {
        const job = validateFramingExport(await boundedRead(signal => client.current.api.job(exportJob.id, signal), controller, 30000,
          "Checking the export timed out. Retry its saved status."), workspace);
        if (!controller.signal.aborted) { failures = 0; setExportJob(job); setExportError(""); if (["queued", "running"].includes(job.state)) timer = setTimeout(poll, 1500); }
      } catch (error) {
        if (error.name === "AbortError" || controller.signal.aborted) return;
        setExportError(error.message);
        failures += 1;
        if (worthRetrying(error)) timer = setTimeout(poll, retryDelay(failures));
      }
    }
    const stop = onReturn(() => { if (failures) poll(); });
    poll(); return () => { stop(); clearTimeout(timer); controller.abort(); };
  }, [exportJob?.id, exportJob?.state, workspace?.edit_revision, pollVersion]);

  function seek(value, selectShot = false) {
    if (!workspace) return;
    time.current = clampTime(value, workspace.sequence); setTimeUs(time.current);
    if (selectShot) { setSelectedId(itemAt(workspace.sequence, time.current).id); setKeyTime(0); }
    if (portrait.current?.readyState >= 1) portrait.current.currentTime = time.current / 1_000_000;
    synchronize(time.current, true); drawGuide();
  }
  function edit(value) { setDrafts(current => ({ ...current, [item.id]: value })); setNotice(""); }
  function changeMode(mode) {
    edit(mode === "automatic" ? autoOverride : { mode, crop: mode === "manual" ? [{ time_us: 0, ...cropFromControls({}, workspace.source_asset.metadata, workspace.sequence) }] : [],
      subject_id: mode === "subject" ? workspace.subjects.find(subject => subject.item_id === item.id)?.subject_id : null,
      regions: mode === "region" ? override.regions.length ? override.regions : [newRegion()] : override.regions }); setKeyTime(0);
  }
  function newRegion() { return { timeline: { start_us: 0, end_us: item.timeline.end_us - item.timeline.start_us },
    box: workspace.subjects.find(subject => subject.item_id === item.id)?.box || { x: .35, y: .3, width: .3, height: .4 }, role: "region", origin: "creator", subject_id: null }; }
  function changeCrop(field, value) {
    const controls = { horizontal: (key.x + key.width / 2) * 100, vertical: (key.y + key.height / 2) * 100,
      zoom: cropZoom(key, fill), [field]: value };
    const rect = cropFromControls(controls, workspace.source_asset.metadata, workspace.sequence, key);
    edit({ ...override, crop: keys.map(entry => entry.time_us === key.time_us ? { time_us: key.time_us, ...rect } : entry) });
  }
  async function operation(label, action) {
    if (request.current) return;
    const controller = new AbortController(); request.current = controller; setBusy(label); setError("");
    wantedPlay.current = false; portrait.current?.pause(); original.current?.pause();
    try { await boundedRead(action, controller, 180000, "The operation timed out. Check the saved correction before retrying."); }
    catch (error) { if (mounted.current && error.name !== "AbortError") { setError(error.message); setPending(Boolean(client.current.pending(identity))); } }
    finally { if (request.current === controller) { request.current = null; if (mounted.current) setBusy(""); } }
  }
  async function acceptSave(value, signal) {
    if (!mounted.current || signal.aborted) return;
    setWorkspace(value); setExportJob(value.export_job); setPending(false); setNotice(`Shot saved in revision ${value.edit_revision}.`);
    setDrafts(current => { const next = { ...current }; delete next[item.id]; return next; });
    onSaved?.(); setBusy("Preparing corrected preview…");
    const preview = await client.current.preview(value, signal);
    if (mounted.current && !signal.aborted) setMedia(current => ({ ...current, portraitUrl: preview.url, revision: value.edit_revision }));
  }
  const people = item ? workspace.subjects.filter(subject => subject.item_id === item.id) : [];
  const choices = item ? framingChoices(workspace, item, override.mode) : null;
  const duration = item ? item.timeline.end_us - item.timeline.start_us : 0;
  const validRegions = (override.regions || []).every(region => region.timeline.start_us >= 0 && region.timeline.start_us < region.timeline.end_us && region.timeline.end_us <= duration &&
    region.box.width > 0 && region.box.height > 0 && region.box.x >= 0 && region.box.y >= 0 && region.box.x + region.box.width <= 1 && region.box.y + region.box.height <= 1);
  const invalid = !validRegions || (override.mode === "region" && !override.regions.length);
  const rate = workspace?.sequence.frame_rate, step = rate ? Math.round(1_000_000 * rate.denominator / rate.numerator) : 1;
  const clock = workspace ? itemAt(workspace.sequence, timeUs) : null;
  const guideCrop = dirty && override.mode === "manual" && clock?.id === item?.id ? cropAt(keys, Math.max(0, timeUs - item.timeline.start_us)) : null;
  const fill = workspace ? fillAperture(workspace.source_asset.metadata, workspace.sequence) : null;
  return <div className="framing-editor" aria-busy={Boolean(busy)} data-framing-cut={identity.cutId} data-framing-revision={workspace?.edit_revision}>
    <h1>Correct framing</h1>
    <p className="framing-muted">Compare the original and portrait, then save one shot.</p>
    {busy && <p role="status">{busy}</p>}
    {error && <div className="framing-error" role="alert"><p>{error}</p><button disabled={Boolean(busy)} onClick={() => setVersion(value => value + 1)}>Load saved framing</button></div>}
    {notice && <p className="framing-saved" role="status">{notice}</p>}
    {pending && <div className="framing-error"><p>A framing save is unconfirmed. Your correction is kept.</p>
      <button disabled={Boolean(busy)} onClick={() => operation("Recovering saved correction…", signal => client.current.retrySave(identity, signal).then(value => acceptSave(value, signal)))}>Retry unconfirmed correction</button></div>}
    {workspace && <>
      {workspace.edit_revision !== workspace.current_revision && <p className="framing-error">Newer edits exist. Load saved framing before another correction.</p>}
      <div className="framing-comparison">
        <figure><figcaption>Original <output aria-live="off" aria-label="Original source time" data-source-us={clock.source.start_us + timeUs - clock.timeline.start_us}>{formatTime(clock.source.start_us + timeUs - clock.timeline.start_us)}</output></figcaption>
          <div className="framing-original"><video ref={original} src={media.sourceUrl} muted playsInline preload="auto" aria-label="Original source" onError={() => setError("The original could not be played. Retry its saved file check.")} />
            {clock.id === item.id && ["automatic", "subject", "both"].includes(override.mode) && people.map((person, index) =>
              <button key={person.subject_id} type="button" className="framing-person" aria-label={`Follow person ${index + 1}`} aria-pressed={override.subject_id === person.subject_id}
                disabled={Boolean(busy) || pending || workspace.edit_revision !== workspace.current_revision}
                onClick={() => edit({ mode: "subject", crop: [], regions: [], subject_id: person.subject_id })}
                style={{ left: `${person.box.x * 100}%`, top: `${person.box.y * 100}%`, width: `${person.box.width * 100}%`, height: `${person.box.height * 100}%` }}><span style={person.box.y < .12 ? { top: "100%", bottom: "auto" } : undefined}>{index + 1}</span></button>)}
            {guideCrop && <div className="framing-crop-guide" aria-hidden="true" style={{ left: `${guideCrop.x * 100}%`, top: `${guideCrop.y * 100}%`, width: `${guideCrop.width * 100}%`, height: `${guideCrop.height * 100}%` }} />}
            {(override.regions || []).filter(region => clock.id === item.id && region.timeline.start_us <= timeUs - item.timeline.start_us && region.timeline.end_us > timeUs - item.timeline.start_us).map((region, index) =>
              <div key={index} className="framing-region-guide" aria-hidden="true" style={{ left: `${region.box.x * 100}%`, top: `${region.box.y * 100}%`, width: `${region.box.width * 100}%`, height: `${region.box.height * 100}%` }} />)}
          </div></figure>
        <figure><figcaption>Portrait <span>{dirty ? "Crop guide" : `Revision ${media.revision}`}</span></figcaption><div className="framing-portrait">
          <video ref={portrait} src={media.portraitUrl} playsInline preload="auto" aria-label="Portrait comparison" onError={() => setError("The portrait could not be played. Retry the saved preview.")} />
          <canvas ref={canvas} hidden={!dirty} aria-label="Unsaved framing guide" />
        </div></figure>
      </div>
      {dirty && <p className="framing-muted">The crop guide shows your change. Save the shot to check caption placement.</p>}
      <div className="framing-transport" role="group" aria-label="Comparison playback">
        <button disabled={Boolean(busy)} onClick={() => { wantedPlay.current = !playing; if (playing) portrait.current.pause(); else portrait.current.play().catch(() => setError("Press play again after loading the preview.")); }}>{playing ? "Pause comparison" : "Play comparison"}</button>
        <button disabled={Boolean(busy)} onClick={() => seek(timeUs - step)}>Previous frame</button><button disabled={Boolean(busy)} onClick={() => seek(timeUs + step)}>Next frame</button>
      </div>
      <label className="framing-seek" htmlFor={`${id}-seek`}>Clip time <output aria-live="off" aria-label="Comparison clip time">{formatTime(timeUs)}</output>
        <input id={`${id}-seek`} type="range" min={0} max={workspace.sequence.duration_us - 1} step={step} value={timeUs}
          disabled={Boolean(busy)} aria-valuetext={formatTime(timeUs)} onChange={event => seek(Number(event.target.value), true)} /></label>
      <div className="framing-shot-choice"><label htmlFor={`${id}-shot`}>Shot<select id={`${id}-shot`} aria-label="Shot" value={item.id} disabled={Boolean(busy) || pending}
        onChange={event => { const next = workspace.sequence.items.find(item => item.id === event.target.value); setSelectedId(next.id); setKeyTime(0); seek(next.timeline.start_us); }}>
          {workspace.sequence.items.map((item, index) => <option key={item.id} value={item.id}>Shot {index + 1} · {formatTime(item.source.start_us)} – {formatTime(item.source.end_us)}{item.framing_review ? " · Review" : ""}</option>)}</select></label>
        <button disabled={Boolean(busy) || !workspace.sequence.items.some(item => item.framing_review)} onClick={() => {
          const flagged = workspace.sequence.items.find(item => item.framing_review && item.timeline.start_us > timeUs) || workspace.sequence.items.find(item => item.framing_review);
          seek(flagged.timeline.start_us, true); }}>Jump to shot needing review</button></div>
      {item.framing_review && <p className="framing-muted">{item.framing_review}</p>}
      <form onSubmit={event => { event.preventDefault(); operation("Saving this shot…", signal => client.current.save(workspace, item.id,
          override.mode === "automatic" ? null : override, signal).then(value => acceptSave(value, signal))); }}>
        <fieldset disabled={Boolean(busy) || pending || workspace.edit_revision !== workspace.current_revision} className="framing-controls"><legend>Shot framing</legend>
          <label htmlFor={`${id}-mode`}>Composition<select id={`${id}-mode`} aria-label="Composition" value={override.mode} onChange={event => changeMode(event.target.value)}>
            <option value="automatic">Captured automatic plan</option><option value="fit">Fit the whole picture</option><option value="fill">Fill the portrait</option>
            <option value="both" disabled={!choices.both}>Keep both people</option><option value="subject" disabled={!choices.subject}>Follow one person</option>
            <option value="region">Protect a region</option><option value="manual">Manual crop</option></select></label>
          {choices.note && <p className="framing-muted">{choices.note}</p>}
          {override.mode === "both" && dirty && <p className="framing-muted">Save the shot to see both people.</p>}
          {override.mode === "subject" && <label htmlFor={`${id}-subject`}>Person<select id={`${id}-subject`} aria-label="Person" value={override.subject_id || ""}
            onChange={event => edit({ ...override, subject_id: event.target.value })}>
            {people.map((person, index) => <option key={person.subject_id} value={person.subject_id}>Person {index + 1} · {person.box.x + person.box.width / 2 < .5 ? "left" : "right"}</option>)}</select></label>}
          {key && override.mode === "manual" && <div className="framing-crop-controls">
            {[["horizontal", "Crop horizontal position", (key.x + key.width / 2) * 100, 0, 100, 1],
              ["vertical", "Crop vertical position", (key.y + key.height / 2) * 100, 0, 100, 1],
              ["zoom", "Crop zoom", cropZoom(key, fill), minimumCropZoom(fill), 8, .05]].map(([field, label, value, min, max, step]) =>
              <label key={field} htmlFor={`${id}-${field}`}>{label}<output aria-live="off">{value.toFixed(field === "zoom" ? 2 : 0)}{field === "zoom" ? "×" : "%"}</output>
                <input id={`${id}-${field}`} type="range" min={min} max={max} step={step} value={value}
                  aria-label={label} aria-valuetext={`${value.toFixed(2)}${field === "zoom" ? " times" : " percent"}`} onChange={event => changeCrop(field, Number(event.target.value))} /></label>)}
            <div className="framing-keyframes" role="group" aria-label="Crop keyframes">{keys.map(key => <button type="button" key={key.time_us} aria-pressed={key.time_us === (keyTime || keys[0].time_us)}
              onClick={() => { setKeyTime(key.time_us); seek(item.timeline.start_us + key.time_us); }}>Keyframe {formatTime(key.time_us)}</button>)}</div>
            <div className="framing-actions"><button type="button" disabled={keys.length >= 64 || clock.id !== item.id} onClick={() => {
              const relative = Math.min(duration - 1, Math.max(0, timeUs - item.timeline.start_us)), crop = cropAt(keys, relative);
              edit({ ...override, crop: [...keys.filter(key => key.time_us !== relative), { time_us: relative, x: crop.x, y: crop.y, width: crop.width, height: crop.height }].sort((a, b) => a.time_us - b.time_us) }); setKeyTime(relative);
            }}>Add keyframe at this time</button>{keys.length > 1 && <button type="button" onClick={() => { edit({ ...override, crop: keys.filter(entry => entry.time_us !== key.time_us) }); setKeyTime(0); }}>Remove selected keyframe</button>}</div>
          </div>}
          {override.mode !== "automatic" && <><p className="framing-muted">Mark what must stay visible during a range within this shot. Position marks on the original picture.</p>
            {(override.regions || []).map((region, index) => <RegionMark key={index} region={region} duration={duration} index={index}
              onChange={region => edit({ ...override, regions: override.regions.map((entry, position) => position === index ? region : entry) })}
              onRemove={() => edit({ ...override, regions: override.regions.filter((entry, position) => position !== index) })} />)}
            <button type="button" disabled={override.regions.length >= 32} onClick={() => edit({ ...override, regions: [...override.regions, newRegion()] })}>Add protected region</button></>}
          {invalid && <p className="framing-error" role="status">The marked region and time range must fit inside this shot.</p>}
        </fieldset>
        <div className="framing-actions"><button className="framing-primary" type="submit" disabled={Boolean(busy) || invalid || pending || workspace.edit_revision !== workspace.current_revision}>Save this shot</button>
          <button type="button" disabled={Boolean(busy) || pending || workspace.edit_revision !== workspace.current_revision} onClick={() => operation("Resetting this shot…", signal => client.current.save(workspace, item.id, null, signal).then(value => acceptSave(value, signal)))}>Reset this shot to automatic</button>
          {workspace.saved && <button type="button" disabled={Boolean(busy)} onClick={() => operation("Preparing saved preview…", async signal => {
            const preview = await client.current.preview(workspace, signal); if (mounted.current && !signal.aborted) setMedia(current => ({ ...current, portraitUrl: preview.url, revision: workspace.edit_revision })); })}>Refresh saved preview</button>}</div>
      </form>
      <div className="framing-export"><h2>Export saved correction</h2><p className="framing-muted">{workspace.saved ? `Revision ${workspace.edit_revision}` : "Save a shot to create a correction revision."}</p>
        {dirty && <p className="framing-muted">Save the current crop guide before exporting it.</p>}
        <div className="framing-actions"><button disabled={Boolean(busy) || !workspace.saved || dirty || pending || ["queued", "running"].includes(exportJob?.state)}
          onClick={() => operation("Submitting corrected export…", async signal => { const job = await client.current.export({ ...workspace, export_job: exportJob }, signal); if (mounted.current && !signal.aborted) setExportJob(job); })}>Export corrected clip</button>
          {exportJob?.state === "completed" && <button className="framing-primary" disabled={Boolean(busy)} onClick={() => operation("Checking corrected download…", async signal => {
            const value = await client.current.download(exportJob, workspace, signal); if (mounted.current && !signal.aborted) { downloadLink.current.href = value.url; downloadLink.current.click(); }
          })}>Download corrected clip</button>}
          {["queued", "running"].includes(exportJob?.state) && <button disabled={Boolean(busy)} onClick={() => operation("Stopping corrected export…", async signal => {
            const job = await client.current.api.cancelJob(exportJob.id, signal); if (mounted.current && !signal.aborted) setExportJob(validateFramingExport(job, workspace)); })}>Cancel export</button>}
          {exportJob?.state === "failed" && exportJob.stages.some(stage => stage.state === "failed" && stage.attempts.length) && <button disabled={Boolean(busy)} onClick={() => operation("Retrying corrected export…", async signal => {
            const stage = exportJob.stages.find(stage => stage.state === "failed" && stage.attempts.length);
            const job = await client.current.api.retryJob(exportJob.id, stage.attempts.at(-1).id, signal); if (mounted.current && !signal.aborted) setExportJob(validateFramingExport(job, workspace)); })}>Retry failed export</button>}
        </div><a ref={downloadLink} hidden download={`clipr-corrected-r${workspace.edit_revision}.mp4`} tabIndex={-1}>Verified corrected download</a>
        {exportJob && <p role="status">Export {exportJob.state}{exportJob.cancel_requested_at ? " · Stop requested" : ""}{exportJob.errors[0] ? ` · ${exportJob.errors[0].message}` : ""}</p>}
        {exportError && <div className="framing-error" role="alert"><p>{exportError}</p><button onClick={() => setPollVersion(value => value + 1)}>Check saved export status</button></div>}
      </div>
    </>}
  </div>;
}
