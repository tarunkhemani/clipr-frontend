import { useId } from "react";
import { styles as s } from "../../ui/styles.js";
import { clipStyles, spokenLanguages } from "./clipStyles.js";

export function ClipStyleFields({ draft, onEdit, disabled }) {
  const id = useId();
  const style = draft.clip_style ?? "best";
  const custom = style === "custom";
  return <fieldset className="clip-style-fields" disabled={disabled}>
    <label htmlFor={`${id}-style`}>What kind of clips?</label>
    <select id={`${id}-style`} style={s.select} value={style} aria-describedby={`${id}-example`}
      onChange={event => onEdit("clip_style", event.target.value)}>
      {Object.entries(clipStyles).map(([value, [label]]) => <option key={value} value={value}>{label}</option>)}
    </select>
    <p id={`${id}-example`}>{clipStyles[style][1]}</p>
    <label htmlFor={`${id}-detail`}>Audience or extra detail {custom ? "(required)" : "(optional)"}</label>
    <textarea id={`${id}-detail`} rows={2} maxLength={500} style={s.textarea} value={draft.audience ?? ""}
      required={custom} onChange={event => onEdit("audience", event.target.value || undefined)} />
    <label htmlFor={`${id}-about`}>What is this video? (optional)</label>
    <textarea id={`${id}-about`} rows={2} maxLength={500} style={s.textarea} value={draft.about ?? ""}
      aria-describedby={`${id}-about-help`} placeholder="Two old friends, Sam and Priya, try street food in Delhi."
      onChange={event => onEdit("about", event.target.value || undefined)} />
    <p id={`${id}-about-help`}>Say who is in it and any running jokes. Clipr uses this to understand the talk and spell names.</p>
  </fieldset>;
}

export function SpokenLanguage({ draft, onEdit, disabled }) {
  const id = useId();
  return <div className="clip-language">
    <label htmlFor={id}>Language in the video</label>
    <select id={id} style={s.select} value={draft.spoken_language ?? ""} aria-describedby={`${id}-help`} disabled={disabled}
      onChange={event => onEdit("spoken_language", event.target.value || undefined)}>
      {Object.entries(spokenLanguages).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select>
    <p id={`${id}-help`}>Pick Hindi if Hindi talk comes out as made-up English. Clipr then listens to those parts once more.</p>
  </div>;
}

export function ClipSearchSummary({ summary, message }) {
  const { style, examined_lines: examined, eligible_lines: eligible, timing_excluded_lines: excluded,
    timing_gap_count: gaps, compared_cuts: compared, reviewed_cuts: reviewed, review_status: status, reason, youtube_evidence_notes: evidence } = summary;
  return <section className="clip-search-summary" aria-label="Saved clip search">
    <p><strong>{clipStyles[style]?.[0] ?? "Clip search"}</strong></p>
    {examined != null && eligible != null && <p>Examined {examined} of {eligible} eligible transcript lines.
      {eligible > examined && ` ${eligible - examined} eligible lines were unexamined.`}</p>}
    {excluded > 0 && <p>Excluded {excluded} {excluded === 1 ? "line" : "lines"} with uncertain timing.</p>}
    {gaps > 0 && <p>{gaps} {gaps === 1 ? "gap" : "gaps"} in transcript timing.</p>}
    {compared > 0 && <p>Compared {compared} possible moments with each other.</p>}
    {reviewed > 0 && <p>Checked {reviewed} {reviewed === 1 ? "cut" : "cuts"} against the source transcript.</p>}
    {status === "incomplete" && <p>Source review was incomplete.</p>}
    {status === "unfinished" && <p>Clip search ended before review finished.</p>}
    {reason && !message?.includes(reason) && <p>{reason}</p>}
    {evidence?.length > 0 && <p>{evidence.join(" ")}</p>}
  </section>;
}
