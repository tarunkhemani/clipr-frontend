import { useState } from "react";
import { formatTime } from "../../playbackTiming.js";

export function CaptionEditControls({ track, origin, textEdits, styleEdits, look, lookChanged, onText, onStyle, onLook, onBoundary, disabled }) {
  const [cueId, setCueId] = useState("");
  const cue = track.groups.find(group => group.id === cueId) || track.groups[0];
  const style = { ...track.style, ...styleEdits };
  const start = origin + cue.timeline.start_us, end = origin + cue.timeline.end_us;
  return <details className="clip-review-details">
    <summary>Edit captions</summary>
    <fieldset className="framing-controls" disabled={disabled}>
      <legend>Caption text and appearance</legend>
      <label>Caption<select value={cue.id} onChange={event => setCueId(event.target.value)}>
        {track.groups.map(group => <option key={group.id} value={group.id}>
          {formatTime(origin + group.timeline.start_us)} · {group.text.slice(0, 70)}
        </option>)}
      </select></label>
      <label>Caption text<textarea rows={2} maxLength={10000} value={textEdits[cue.id] ?? cue.text}
        onChange={event => onText(cue.id, event.target.value)} /></label>
      <p className="framing-muted">Source {formatTime(start)} – {formatTime(end)} · {cue.words.length ? "Word timing" : "Phrase timing"}</p>
      <div className="clip-review-buttons">
        <button type="button" onClick={() => onBoundary("start", start)}>Start at caption</button>
        <button type="button" onClick={() => onBoundary("end", end)}>End after caption</button>
      </div>
      <label>Caption look<select value={look} onChange={event => onLook(event.target.value)}>
        <option value="big-yellow">Big Yellow</option><option value="classic">Classic box</option>
      </select></label>
      {lookChanged ? <p className="framing-muted">Save to switch the whole clip. You can then change its size, position and colors.</p> :
      <div className="framing-fields clip-review-style">
        <label>Caption size<input type="number" min="1" max="300" step="1" value={style.size}
          onChange={event => onStyle("size", event.target.value)} /></label>
        <label>Caption position<select value={style.position} onChange={event => onStyle("position", event.target.value)}>
          <option value="top">Top</option><option value="center">Center</option><option value="bottom">Bottom</option>
        </select></label>
        <label>Text color<input type="color" value={style.color} onChange={event => onStyle("color", event.target.value)} /></label>
        <label>Spoken word color<input type="color" value={style.highlight_color}
          onChange={event => onStyle("highlight_color", event.target.value)} /></label>
      </div>}
    </fieldset>
  </details>;
}

export function ManualFramingControls({ framing, minZoom, onChange, disabled }) {
  return <details className="clip-review-details">
    <summary>Correct framing</summary>
    <fieldset className="framing-controls" disabled={disabled}>
      <legend>Portrait composition</legend>
      <label>Composition<select value={framing.mode} onChange={event => onChange("mode", event.target.value)}>
        <option value="fit">Fit the whole picture</option><option value="fill">Fill the portrait</option>
        <option value="manual">Adjust crop</option>
      </select></label>
      {framing.mode === "manual" && [
        ["horizontal", "Horizontal position", 0, 100, 1],
        ["vertical", "Vertical position", 0, 100, 1],
        ["zoom", "Zoom", minZoom, 8, .05],
      ].map(([key, label, min, max, step]) => <label key={key}>
        {label} <span aria-hidden="true">{framing[key]}</span>
        <input type="range" min={min} max={max} step={step} value={framing[key]}
          onChange={event => onChange(key, Number(event.target.value))} />
      </label>)}
    </fieldset>
  </details>;
}
