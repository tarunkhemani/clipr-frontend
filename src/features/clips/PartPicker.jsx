import { useEffect, useState } from "react";
import { createProjectClient } from "../../projectClient.js";
import { styles as s } from "../../ui/styles.js";
import { clockText, createVideoLengths, limitText, needsPart, parseTime } from "./videoPart.js";

// Shared by every project in this tab, so that a video is asked for once.
export const videoLengths = createVideoLengths((url, signal) => createProjectClient().videoLength(url, signal));

function TimeInput({ id, label, value, placeholder, disabled, invalid, onChange }) {
  const [text, setText] = useState(value === undefined ? "" : clockText(value));
  useEffect(() => {
    // Keep what somebody is typing. Only another saved time replaces it.
    if ((parseTime(text) ?? undefined) !== value) setText(value === undefined ? "" : clockText(value));
  }, [value]);
  return <div>
    <label htmlFor={id}>{label}</label>
    <input id={id} type="text" autoComplete="off" spellCheck={false} maxLength={12} placeholder={placeholder} style={s.input}
      aria-invalid={invalid || undefined} aria-describedby="part-note" value={text} disabled={disabled} onChange={event => {
        const next = event.target.value, seconds = parseTime(next);
        setText(next);
        onChange(seconds ?? undefined, seconds === null);
      }} />
  </div>;
}

/** `part` has the chosen times. `length` is what is known about the video, `checking` says that it is being asked, and `showLength` says it also for a whole video. */
export function PartPicker({ open, part, bad, length, checking, longest, problem, showProblem, showLength, disabled, onOpen, onChange }) {
  const needed = needsPart(length, longest);
  const complete = !problem && part?.end !== undefined;
  const about = checking ? "Checking how long this video is…"
    : length?.seconds ? `This video is ${clockText(length.seconds)} long.${needed ? ` Choose a part of up to ${limitText(longest)}.` : ""}`
    : length?.live ? "This is a live stream, or its site is still processing it. Clipr can use it once it is ready."
    : needed ? `This video is too long to use whole. Choose a part of up to ${limitText(longest)}.`
    : length?.failed ? "Clipr could not check how long this video is. You can still choose a part." : "";
  return <fieldset className="clip-part">
    <legend>Part of the video</legend>
    <label className="clip-file-choice"><input type="checkbox" checked={open} disabled={disabled || needed}
      onChange={event => onOpen(event.target.checked)} />Use only part of this video</label>
    {!open && showLength && <p role="status">{about}</p>}
    {open && <>
      <p role="status">{about}</p>
      <div className="clip-part-times">
        <TimeInput id="part-start" label="Start" placeholder="0:00:00" value={part?.start} disabled={disabled}
          invalid={bad.start || (showProblem && problem?.find === "#part-start")}
          onChange={(start, wrong) => onChange({ start, end: part?.end }, { ...bad, start: wrong })} />
        <TimeInput id="part-end" label="End" placeholder={length?.seconds && !needed ? clockText(length.seconds) : "1:30:00"} value={part?.end} disabled={disabled}
          invalid={bad.end || (showProblem && problem?.find === "#part-end")}
          onChange={(end, wrong) => onChange({ start: part?.start, end }, { ...bad, end: wrong })} />
      </div>
      <p id="part-note" aria-live="polite">{complete
        ? `Clips come from ${clockText(part.start ?? 0)} to ${clockText(part.end)}, which is ${clockText(part.end - (part.start ?? 0))} long.`
        : "Write times like 1:30:00 or 90:00. An empty start means the beginning."}</p>
    </>}
  </fieldset>;
}
