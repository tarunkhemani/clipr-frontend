import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { createPlaybackClient } from "../playbackClient.js";
import { activeGroupIndex, activeWordIds, captionVtt, formatTime, secondsToUs, sequenceTimeUs, sourceClocks } from "../playbackTiming.js";
import { boundedRead } from "../readClient.js";
import "../ui/player.css";

function Transcript({ track, timeUs, onSeek }) {
  const [follow, setFollow] = useState(true), [page, setPage] = useState(0);
  const scroll = useRef(null), groups = track?.groups || [];
  const index = activeGroupIndex(groups, timeUs), active = activeWordIds(groups[index], timeUs);
  const size = 40, currentPage = follow && index >= 0 ? Math.floor(index / size) : page;
  useEffect(() => {
    if (follow && index >= 0) {
      setPage(Math.floor(index / size));
      const container = scroll.current, current = container?.querySelector('[aria-current="true"]');
      if (current && container) {
        const top = current.getBoundingClientRect().top - container.getBoundingClientRect().top + container.scrollTop;
        if (top < container.scrollTop || top + current.offsetHeight > container.scrollTop + container.clientHeight) {
          container.scrollTop = Math.max(0, top - container.clientHeight / 3);
        }
      }
    }
  }, [follow, index, currentPage]);
  if (!groups.length) return <p className="player-note">No timed transcript was saved for this video.</p>;
  return <section className="player-transcript" aria-label="Synchronized transcript">
    <div className="player-transcript-heading"><h3>Transcript</h3>
      <label><input type="checkbox" checked={follow} onChange={event => setFollow(event.target.checked)} /> Follow playback</label>
    </div>
    <p className="player-note">Select a word or phrase to seek.</p>
    <div className="player-transcript-scroll" ref={scroll}>
      {groups.slice(currentPage * size, (currentPage + 1) * size).map(group => {
        const selected = groups[index]?.id === group.id;
        return <div key={group.id} className={"player-phrase" + (selected ? " current" : "")} data-caption-id={group.id}>
          <button className="player-phrase-time" aria-label={"Seek to phrase at " + formatTime(group.timeline.start_us)}
            onClick={() => onSeek(group.timeline.start_us)}>{formatTime(group.timeline.start_us)}</button>
          <div>{group.words.length ? group.words.map(word => <button key={word.id} data-word-id={word.id}
            className="player-word" aria-current={active.has(word.id) ? "true" : undefined}
            aria-label={"Seek to “" + word.text + "” at " + formatTime(word.timeline.start_us)}
            onClick={() => onSeek(word.timeline.start_us)}>{word.text}</button>) :
            <button className="player-word player-coarse" aria-current={selected ? "true" : undefined}
              onClick={() => onSeek(group.timeline.start_us)}>{group.text}<span>Phrase timing</span></button>}</div>
        </div>;
      })}
    </div>
    {groups.length > size && <div className="player-text-pages">
      <button disabled={currentPage === 0} onClick={() => { setFollow(false); setPage(currentPage - 1); }}>Earlier text</button>
      <span>{currentPage * size + 1}–{Math.min(groups.length, (currentPage + 1) * size)} of {groups.length} phrases</span>
      <button disabled={(currentPage + 1) * size >= groups.length} onClick={() => { setFollow(false); setPage(currentPage + 1); }}>Later text</button>
    </div>}
  </section>;
}

function Thumbnails({ manifest, client, onSeek }) {
  const [files, setFiles] = useState({}), [version, setVersion] = useState(0);
  const thumbnails = manifest.thumbnails;
  useEffect(() => {
    let active = true;
    const requests = thumbnails.map(thumbnail => {
      const controller = new AbortController();
      boundedRead(signal => client.thumbnail(thumbnail, signal), controller, 15000, "Thumbnail loading timed out.")
        .then(url => { if (active) setFiles(current => ({ ...current, [thumbnail.asset_id]: { url } })); })
        .catch(error => { if (active && error.name !== "AbortError") setFiles(current => ({ ...current, [thumbnail.asset_id]: { error: error.message } })); });
      return controller;
    });
    return () => { active = false; requests.forEach(controller => controller.abort()); };
  }, [client, thumbnails, version]);
  if (!thumbnails.length) return null;
  return <div className="player-filmstrip" role="group" aria-label="Video thumbnails">
    {thumbnails.map(thumbnail => <button key={thumbnail.asset_id} className="player-thumbnail" data-thumbnail-time={thumbnail.time_us}
      aria-label={"Seek to thumbnail at " + formatTime(thumbnail.time_us)} onClick={() => onSeek(thumbnail.time_us)}>
      {files[thumbnail.asset_id]?.url ? <img src={files[thumbnail.asset_id].url} alt="" loading="lazy"
        onError={() => setFiles(current => ({ ...current, [thumbnail.asset_id]: { error: "Thumbnail unavailable." } }))} /> :
        <span className="player-thumbnail-placeholder">{files[thumbnail.asset_id]?.error ? "Unavailable" : "Loading…"}</span>}
      <span>{formatTime(thumbnail.time_us)}</span>
    </button>)}
    {Object.values(files).some(file => file.error) && <button className="player-thumbnail-retry" onClick={() => setVersion(value => value + 1)}>Retry thumbnails</button>}
  </div>;
}

/** With `tools`, the page has its own closed "Details" for everything but the video: { slot: its element, open: whether it was opened }. */
export function PlaybackReview({ media, jobId, projectId, revision, title, onExactError, onOpenFraming, position, tools }) {
  const wanted = !tools || tools.open;
  const [info, setInfo] = useState({ loading: true }), [version, setVersion] = useState(0);
  const [preview, setPreview] = useState({}), [mode, setMode] = useState("exact");
  const [timeUs, setTimeUs] = useState(0), [ready, setReady] = useState(false), [previewCaptions, setCaptionsOn] = useState(null);
  const [trackUrl, setTrackUrl] = useState(""), [playNotice, setPlayNotice] = useState("");
  const video = useRef(null), track = useRef(null), client = useRef(null), request = useRef(null);
  const pending = useRef(position?.current ?? null), mounted = useRef(true);
  const modeIntent = useRef(0);
  const captionChoice = useRef(null);
  const captionsOn = previewCaptions ?? (Boolean(info.manifest?.captions) && info.manifest.captions_burned !== false);
  captionChoice.current = { mode, on: captionsOn };
  const sliderId = useId(), captionId = useId();
  if (!client.current) client.current = createPlaybackClient();
  const identity = { jobId, projectId, revision, assetId: media.assetId };
  const manifest = info.manifest;
  const outputDuration = manifest?.output_duration_us ?? manifest?.sequence.duration_us;
  const durationUs = outputDuration || Math.round((video.current?.duration || 0) * 1_000_000);
  const draftUrl = captionsOn && preview.captionedUrl ? preview.captionedUrl : preview.url;
  const url = mode === "interactive" && draftUrl ? draftUrl : media.url;

  useEffect(() => {
    mounted.current = true;
    const controller = new AbortController();
    if (!wanted) return () => { mounted.current = false; };
    setInfo(current => ({ ...current, loading: true, error: "" }));
    boundedRead(signal => client.current.read(identity, signal), controller, 30000, "Loading the transcript timed out. Retry to reconnect.")
      .then(value => { if (!controller.signal.aborted) setInfo({ manifest: value, loading: false }); })
      .catch(error => { if (mounted.current && error.name !== "AbortError") setInfo(current => ({ ...current, loading: false, error: error.message, code: error.code })); });
    return () => { mounted.current = false; controller.abort(); request.current?.abort(); request.current = null; };
  }, [jobId, projectId, revision, media.assetId, version, wanted]);

  useEffect(() => {
    if (mode !== "interactive" || !manifest?.captions || manifest.captioned_asset_id) { setTrackUrl(""); return; }
    const objectUrl = URL.createObjectURL(new Blob([captionVtt(manifest.captions)], { type: "text/vtt" }));
    setTrackUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [mode, manifest?.recipe_hash, manifest?.captioned_asset_id]);
  function applyCaptions() {
    if (track.current?.track) track.current.track.mode = captionChoice.current.mode === "interactive" && captionChoice.current.on ? "showing" : "disabled";
  }
  useEffect(applyCaptions, [mode, captionsOn, trackUrl]);
  useEffect(() => {
    const tracks = video.current?.textTracks;
    if (!tracks || mode !== "interactive") return;
    const changed = () => {
      if (track.current?.readyState === 2 && captionChoice.current.mode === "interactive") setCaptionsOn(track.current.track.mode === "showing");
    };
    tracks.addEventListener("change", changed);
    return () => tracks.removeEventListener("change", changed);
  }, [mode, trackUrl]);

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let frameId, animationId, disposed = false;
    const update = seconds => {
      if (disposed) return;
      const time = secondsToUs(seconds ?? element.currentTime,
        outputDuration || Math.round((Number.isFinite(element.duration) ? element.duration : 0) * 1_000_000));
      setTimeUs(time);
      if (position && !pending.current && element.readyState >= 1) position.current = {
        timeUs: time, playing: !element.paused, settings: { muted: element.muted, volume: element.volume, playbackRate: element.playbackRate },
      };
    };
    const stopFrames = () => {
      if (frameId !== undefined) element.cancelVideoFrameCallback?.(frameId);
      if (animationId !== undefined) cancelAnimationFrame(animationId);
      frameId = animationId = undefined;
    };
    function frame(now, metadata) {
      update(metadata.mediaTime);
      if (!disposed && !element.paused) frameId = element.requestVideoFrameCallback(frame);
    }
    function fallback() {
      update();
      if (!disposed && !element.paused) animationId = requestAnimationFrame(fallback);
    }
    const startFrames = () => {
      stopFrames();
      if (element.requestVideoFrameCallback) frameId = element.requestVideoFrameCallback(frame);
      else animationId = requestAnimationFrame(fallback);
    };
    const onTime = () => update();
    const onPause = () => { stopFrames(); update(); };
    const onMetadata = () => {
      setReady(true);
      if (pending.current) {
        const receipt = pending.current;
        pending.current = null;
        if (receipt.settings) {
          element.muted = receipt.settings.muted;
          element.volume = receipt.settings.volume;
          element.playbackRate = receipt.settings.playbackRate;
        }
        element.currentTime = Math.min(receipt.timeUs / 1_000_000, element.duration);
        if (receipt.playing) element.play().catch(() => { if (!disposed) setPlayNotice("Press play to continue from the same time."); });
      }
      update();
      applyCaptions();
    };
    setReady(element.readyState >= 1);
    element.addEventListener("loadedmetadata", onMetadata);
    element.addEventListener("play", startFrames);
    element.addEventListener("pause", onPause);
    element.addEventListener("seeked", onTime);
    element.addEventListener("timeupdate", onTime);
    element.addEventListener("ended", onPause);
    if (element.readyState >= 1) onMetadata();
    if (!element.paused) startFrames();
    return () => {
      disposed = true; stopFrames();
      element.removeEventListener("loadedmetadata", onMetadata); element.removeEventListener("play", startFrames);
      element.removeEventListener("pause", onPause); element.removeEventListener("seeked", onTime);
      element.removeEventListener("timeupdate", onTime); element.removeEventListener("ended", onPause);
    };
  }, [url, manifest?.recipe_hash]);

  function keepPosition() {
    const element = video.current;
    // Another source can have metadata before React has restored its playhead.
    if (pending.current) return;
    pending.current = { timeUs: secondsToUs(element?.currentTime || 0, durationUs), playing: element ? !element.paused : false,
      settings: element && { muted: element.muted, volume: element.volume, playbackRate: element.playbackRate } };
    if (position) position.current = pending.current;
  }
  function seek(value) {
    if (!Number.isSafeInteger(value) || value < 0 || !durationUs) return;
    const next = Math.min(durationUs, value);
    setTimeUs(next); setPlayNotice("");
    if (video.current?.readyState >= 1) { pending.current = null; video.current.currentTime = next / 1_000_000; }
    else pending.current = { timeUs: next, playing: false };
  }
  async function interactive() {
    if (!manifest || request.current || preview.busy) return;
    if (mode === "interactive" && preview.url && !preview.error) return;
    const controller = new AbortController();
    const intent = ++modeIntent.current;
    request.current = controller;
    setPreview(current => ({ ...current, busy: true, error: "" }));
    try {
      const timeout = await client.current.timeoutForPreview(manifest, controller.signal);
      if (controller.signal.aborted) return;
      const value = await boundedRead(signal => manifest.clean_asset_id ? client.current.draft(manifest, signal) :
        client.current.prepare(identity, manifest.recipe_hash, signal),
        controller, timeout, "Opening the interactive preview timed out. Check for its saved result before retrying.");
      if (!mounted.current || controller.signal.aborted) return;
      setInfo({ manifest: value.manifest, loading: false });
      setPreview({ url: value.url, captionedUrl: value.captionedUrl });
      if (intent === modeIntent.current) { keepPosition(); setMode("interactive"); setPlayNotice(""); }
    } catch (error) {
      if (mounted.current && error.name !== "AbortError") {
        setPreview(current => ({ ...current, busy: false, error: error.message }));
        if (["asset_missing", "asset_expired"].includes(error.code)) setVersion(value => value + 1);
      }
    } finally { if (request.current === controller) request.current = null; }
  }
  async function playbackError() {
    if (mode === "exact") { onExactError(); return; }
    keepPosition(); setMode("exact");
    setPreview(current => ({ ...current, error: "The interactive preview could not be played. The exact output has its own playback and download check." }));
  }
  const clocks = manifest ? sourceClocks(manifest, timeUs) : [];
  const rate = manifest?.sequence.frame_rate, stepUs = rate ? Math.max(1, Math.round(1_000_000 * rate.denominator / rate.numerator)) : 1000;
  const modes = <>
    <div className="player-modes" role="group" aria-label="Preview mode">
      <button aria-pressed={mode === "exact"} onClick={() => { modeIntent.current += 1; if (mode !== "exact") { keepPosition(); setMode("exact"); } }}>Exact output</button>
      <button aria-pressed={mode === "interactive"} disabled={!manifest || preview.busy || info.loading}
        onClick={interactive}>{preview.busy ? "Preparing preview…" : "Interactive preview"}</button>
    </div>
    <p className="player-note" role="status" aria-atomic="true">{preview.busy ? "Preparing the interactive preview…" : mode === "interactive" ? "Interactive preview selected" : "Exact output selected"}</p>
    <p className="player-note">{mode === "exact" ? <>
      Exact output plays the full-resolution MP4. {manifest?.captions ?
        "Open Interactive preview to compare captions and seek by thumbnail." : "Open Interactive preview to seek by thumbnail."}
    </> : manifest?.captions ? "Select a thumbnail or a timed phrase to jump to that moment." : "Select a thumbnail to jump to that moment."}</p>
  </>;
  const screen = <div className="player-screen">
      <video ref={video} key={url} src={url} controls playsInline preload="metadata" aria-label={title} onError={playbackError}>
        {trackUrl && mode === "interactive" && !preview.captionedUrl && <track ref={track} src={trackUrl} kind="captions" label="Synchronized captions"
          default={captionsOn} onLoad={applyCaptions} />}
      </video>
    </div>;
  const controls = <>
    {mode === "interactive" && manifest?.captions && <div className="player-caption-choice">
      <label htmlFor={captionId}><input id={captionId} type="checkbox" checked={captionsOn}
        onChange={event => {
          if (preview.captionedUrl) keepPosition();
          setCaptionsOn(event.target.checked);
        }} /> Show captions in preview</label>
      <span>Preview only · {preview.captionedUrl ? "Saved caption placement" : "Browser caption styling"}</span>
    </div>}
    {ready && durationUs > 0 && <div className="player-timeline">
      <dl className="player-clocks" aria-live="off"><div><dt>Output</dt><dd><output aria-live="off" aria-label="Sequence time">{formatTime(timeUs)}</output><span> / {formatTime(durationUs)}</span></dd></div>
        {clocks.map(clock => <div key={clock.label + clock.assetId}><dt>{clock.label}{clock.loop ? " · looping" : ""}</dt>
          <dd><output aria-live="off" aria-label={clock.label + " time"} data-source-asset={clock.assetId}>{formatTime(clock.timeUs)}</output></dd></div>)}
      </dl>
      <label className="player-seek-label" htmlFor={sliderId}>Seek in video</label>
      <input id={sliderId} type="range" min={0} max={durationUs} step={stepUs} value={timeUs} disabled={!ready}
        aria-valuetext={formatTime(timeUs) + " of " + formatTime(durationUs)} onChange={event => seek(Number(event.target.value))} />
      <div className="player-seek-actions"><button onClick={() => seek(Math.max(0, timeUs - 5_000_000))} aria-label="Seek backward five seconds">−5s</button>
        <button onClick={() => seek(timeUs + 5_000_000)} aria-label="Seek forward five seconds">+5s</button></div>
    </div>}
    {manifest && <Thumbnails manifest={manifest} client={client.current} onSeek={seek} />}
    {playNotice && <p className="player-note" role="status">{playNotice}</p>}
    {preview.error && <div className="player-issue" role="alert"><p>{preview.error}</p>
      <button disabled={info.loading} onClick={() => setVersion(value => value + 1)}>Check saved preview</button></div>}
    {info.loading && <p className="player-note" role="status">Loading synchronized text…</p>}
    {info.error && <div className="player-issue"><p>{info.error}</p>
      {info.code !== "playback_unavailable" && <button onClick={() => setVersion(value => value + 1)}>Retry transcript and preview check</button>}</div>}
    {manifest && <>
      {manifest.warnings.map(warning => <p className="player-note" key={warning}>{warning}</p>)}
      <Transcript track={manifest.captions} timeUs={timeUs} onSeek={seek} />
    </>}
    {manifest && onOpenFraming && <div className="player-modes"><button onClick={() => {
      const instant = sequenceTimeUs(manifest, secondsToUs(video.current?.currentTime || 0, durationUs));
      video.current?.pause(); onOpenFraming(Math.min(manifest.sequence.duration_us - 1, instant));
    }}>Correct framing</button></div>}
  </>;
  return <div className="player-review" data-playback-mode={mode} data-playback-revision={revision}>
    {!tools && modes}{screen}{!tools && controls}
    {tools?.slot && wanted && createPortal(<div className="player-review">{modes}{controls}</div>, tools.slot)}
  </div>;
}
