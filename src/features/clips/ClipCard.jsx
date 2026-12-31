import { useState } from "react";
import { styles as s } from "../../ui/styles.js";
import { ClipResultPlayer } from "./ClipResultPlayer.jsx";
import { ClipDeliveries } from "./Publishing.jsx";
import { PostClip } from "./PostClip.jsx";
import { readKept } from "./reviewEdits.js";
import { formatTime } from "../../playbackTiming.js";
import { projectHref } from "../../projectRoutes.js";
import { RouteLink } from "../projects/RouteLink.jsx";

// Drafts saved before December 27, 2026 were transcript excerpts that no model picked, so they keep their old label.
const draftLabels = { checked: "AI pick · checked, not ranked", unfinished: "AI pick · not reviewed" };

function WhyThisClip({ clip, job, scoreColor }) {
  const recommendation = clip.recommendation, draft = clip.selection_method === "transcript_draft";
  const singlePass = ["model_transcript", "model_shortlist"].includes(clip.selection_method);
  return <>
    <div style={s.metaLabel}>SUGGESTION REASON</div>
    <p style={s.metaText}>{recommendation?.reason ?? clip.why_viral}</p>
    <div style={s.metaLabel}>{recommendation ? "SPOKEN OPENING" : "OPENING HOOK"}</div>
    <blockquote style={s.hookText}>“{recommendation?.opening.text ?? clip.hook}”</blockquote>
    {recommendation ? <>
      <div style={s.metaLabel}>TRANSCRIPT EVIDENCE</div>
      <blockquote style={s.hookText}>“{recommendation.evidence_quote}”</blockquote>
      <p className="job-muted">{job.selection_summary ? "Opening, payoff and context reviewed from the source transcript."
        : "Reviewed from the transcript."}</p>
      {recommendation.uncertainty.length > 0 && <div className="job-muted">
        <p>Details viewers may have to infer</p>
        <ul>{recommendation.uncertainty.map((guess, index) => <li key={index}>{guess}</li>)}</ul>
      </div>}
      <p className="job-muted">Source {formatTime(recommendation.source.start_us)} – {formatTime(recommendation.source.end_us)}</p>
    </> : !draft && <>
      <p className="job-muted">{singlePass ? "Selected in one transcript review."
        : "The score is an editorial suggestion. Audience response has not been measured."}</p>
      <div style={s.scoreBar} aria-hidden="true"><div style={{ ...s.scoreBarFill, width: `${(clip.viral_score / 10) * 100}%`, background: scoreColor }} /></div>
    </>}
  </>;
}

export function ClipCard({ clip, job, onEditDraft, onOpenFraming, onSaved, publishing, canPost, publicPosting }) {
  const recommendation = clip.recommendation, draft = clip.selection_method === "transcript_draft";
  const scoreColor = clip.viral_score >= 8 ? "#c8f000" : clip.viral_score >= 6 ? "#ffa500" : "#fff";
  // The transcript, thumbnails and clocks are only loaded once somebody opens the details.
  const [slot, setSlot] = useState(null), [optionSlot, setOptionSlot] = useState(null), [opened, setOpened] = useState(false), [duration, setDuration] = useState(null);
  const unsaved = clip.asset_id && readKept(job.job_id, clip.asset_id);
  return (
    <article style={s.card} className="clip-card" aria-label={"Clip " + clip.clip_number}
      data-cut-id={recommendation?.cut_id} data-start-us={recommendation?.source.start_us}
      data-end-us={recommendation?.source.end_us} data-rank={recommendation?.rank}>
      <div style={s.cardTop}>
        <div style={s.clipNum}>CLIP {clip.clip_number}{duration !== null && <> · <time aria-label="Video duration" dateTime={`PT${duration}S`}>{duration}s</time></>}</div>
        {draft ? <span className="job-muted">{draftLabels[clip.draft_review] ?? "Transcript draft"}</span> : recommendation ? <span className="job-muted">Rank {recommendation.rank}</span>
          : <span style={{ ...s.scoreBadge, color: scoreColor, borderColor: scoreColor }}>Score {clip.viral_score}/10</span>}
      </div>
      <h2 style={s.clipTitle}>{clip.title}</h2>
      <ClipResultPlayer key={job.job_id + ":" + clip.asset_id} job={job} clip={clip} onEditDraft={onEditDraft} onSaved={onSaved}
        onOpenFraming={recommendation && onOpenFraming ? timeUs => onOpenFraming(clip, job, timeUs) : undefined}
        tools={{ slot, optionSlot, open: opened }} onDuration={setDuration}
        actions={job.project_id && clip.asset_id && <RouteLink className="job-button clip-review-link"
          href={projectHref(job.project_id, { jobId: job.job_id, clipReview: clip.asset_id })}>Review cut</RouteLink>} />
      {unsaved && <p className="clip-unsaved">Unsaved changes in Review cut</p>}
      {clip.needs_media && <p className="job-muted">Depends on sound or picture. {clip.seen
        ? `Clipr looked at a few stills but could not listen: “${clip.seen}” Watch it before you post.`
        : "Clipr only read the words, so watch it before you post."}</p>}
      {clip.captions_left_out > 0 && <p className="job-muted">{clip.captions_left_out === 1 ? "One caption is" : `${clip.captions_left_out} captions are`} missing
        from the video, because the caption fonts do not have these letters. The clip itself is complete.</p>}
      <ClipDeliveries status={publishing} assetId={clip.asset_id} />
      {canPost && clip.asset_id && <PostClip clip={clip} job={job} publicPosting={publicPosting} />}
      <details className="clip-more" onToggle={event => { if (event.currentTarget.open) setOpened(true); }}>
        <summary>Details, captions and speed</summary>
        <div ref={setOptionSlot} />
        <WhyThisClip clip={clip} job={job} scoreColor={scoreColor} />
        <div ref={setSlot} />
      </details>
    </article>
  );
}
