import { styles as s } from "../../ui/styles.js";
import { VideoPlayer } from "../../components/VideoPlayer.jsx";
import { formatTime } from "../../playbackTiming.js";
import { projectHref } from "../../projectRoutes.js";
import { RouteLink } from "../projects/RouteLink.jsx";

export function ClipCard({ clip, job, onEditDraft, onOpenFraming }) {
  const recommendation = clip.recommendation;
  const draft = clip.selection_method === "transcript_draft";
  const singlePass = ["model_transcript", "model_shortlist"].includes(clip.selection_method);
  const scoreColor = clip.viral_score >= 8 ? "#c8f000" : clip.viral_score >= 6 ? "#ffa500" : "#fff";
  return (
    <article style={s.card} className="clip-card" aria-label={"Clip " + clip.clip_number}
      data-cut-id={recommendation?.cut_id} data-start-us={recommendation?.source.start_us}
      data-end-us={recommendation?.source.end_us} data-rank={recommendation?.rank}>
      <div style={s.cardTop}>
        <div style={s.clipNum}>CLIP {clip.clip_number}</div>
        {draft ? <span className="job-muted">Transcript draft</span> : recommendation ? <span className="job-muted">Rank {recommendation.rank}</span>
          : <span style={{ ...s.scoreBadge, color: scoreColor, borderColor: scoreColor }}>Score {clip.viral_score}/10</span>}
      </div>
      <h2 style={s.clipTitle}>{clip.title}</h2>
      <VideoPlayer job={job} assetId={clip.asset_id} title={"Clip " + clip.clip_number + " preview"}
        downloadName={"clip_" + clip.clip_number + ".mp4"} downloadLabel="↓ DOWNLOAD" onEditDraft={onEditDraft}
        onOpenFraming={recommendation && onOpenFraming ? timeUs => onOpenFraming(clip, job, timeUs) : undefined} />
      <div style={s.metaLabel}>{recommendation ? "SPOKEN OPENING" : "OPENING HOOK"}</div>
      <blockquote style={s.hookText}>“{recommendation?.opening.text ?? clip.hook}”</blockquote>
      <div style={s.metaLabel}>SUGGESTION REASON</div>
      <p style={s.metaText}>{recommendation?.reason ?? clip.why_viral}</p>
      {recommendation ? <>
        <div style={s.metaLabel}>TRANSCRIPT EVIDENCE</div>
        <blockquote style={s.hookText}>“{recommendation.evidence_quote}”</blockquote>
        <p className="job-muted">Reviewed from the transcript.</p>
        {recommendation.uncertainty.length > 0 && <div className="job-muted">
          <p>Details viewers may have to infer</p>
          <ul>{recommendation.uncertainty.map((guess, index) => <li key={index}>{guess}</li>)}</ul>
        </div>}
      </> : !draft && <p className="job-muted">{singlePass ? "Selected in one transcript review."
        : "The score is an editorial suggestion. Audience response has not been measured."}</p>}
      <div style={s.cardBottom}>
        <div style={s.duration}>{clip.duration}s</div>
        {recommendation && <span className="job-muted">Source {formatTime(recommendation.source.start_us)} – {formatTime(recommendation.source.end_us)}</span>}
        {job.project_id && clip.asset_id && <RouteLink className="project-back"
          href={projectHref(job.project_id, { jobId: job.job_id, clipReview: clip.asset_id })}>Review cut</RouteLink>}
      </div>
      {!recommendation && !draft && <div style={s.scoreBar} aria-hidden="true"><div style={{ ...s.scoreBarFill, width: `${(clip.viral_score / 10) * 100}%`, background: scoreColor }} /></div>}
    </article>
  );
}
