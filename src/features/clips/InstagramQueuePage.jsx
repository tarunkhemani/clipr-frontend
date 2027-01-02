import { useEffect, useRef, useState } from "react";
import { useRead } from "../../hooks/useRead.js";
import { VideoUpload } from "../../components/VideoUpload.jsx";
import { newProjectHref, projectHref } from "../../projectRoutes.js";
import { RouteLink } from "../projects/RouteLink.jsx";
import { formatSlot } from "./publishing.js";
import { NumberedCaptions, ReelCaptionFields } from "./Publishing.jsx";
import { answers, forPlatform, similarText, titleProblem } from "./clipPosts.js";
import { captionText, entrySource, fitsDescription, hasWritten, instagramApi, nextPosts, ownerRead, reelCaption, reelPermalink, shortLink, youtubeLimit } from "./instagramQueue.js";
import "./publishing.css";

const stateLabels = {
  waiting: "Waiting to process", waiting_storage: "Waiting for storage", waiting_capacity: "Waiting for processing capacity",
  needs_original: "Needs original", running: "Processing", stopping: "Stopping", queued: "Queued",
  completed: "Clips ready", partial: "Some clips ready", failed: "Failed", cancelled: "Cancelled",
  pending: "Waiting for clips", ready: "Scheduled", complete: "No pending posts", paused: "Paused",
  needs_review: "Needs attention", preparing: "Preparing", retrying: "Scheduled to retry", published: "Published",
};
const stageLabels = { import: "Preparing source", prepare_source: "Opening original", transcription: "Transcribing audio",
  selection: "Finding clips", render: "Rendering clips" };
const reasons = {
  account_unavailable: "Reconnect the original account.",
  account_changed: "Reconnect the original account.",
  publishing_original_required: "Attach a copy of your original video.",
  publishing_original_conflict: "Check the original attached to this link.",
  publishing_disabled: "Pending posts were cancelled.",
  link_site_off: "Links to this site are switched off on this Clipr.",
  import_too_long: "The video is too long to use whole. Queue the link again with a part of it.",
  import_part_invalid: "The chosen part does not work. Queue the link again with another part.",
  import_part_outside_video: "The chosen part is outside the video. Queue the link again with another part.",
  source_ineligible: "The original is no longer eligible.",
  destination_not_authorized: "One approved account is no longer connected, so nothing was scheduled there.",
  staged_media_expired: "The private copy expired.",
  staging_hold_expired: "The private copy could not be prepared before its deadline.",
  staging_storage_full: "Private publishing storage is full. Some clips could not be scheduled.",
  staging_file_too_large: "This clip exceeds the private publishing storage limit.",
  staging_window_exceeded: "The schedule exceeds the private copy’s recovery window.",
  staging_deadline_near: "The private copy is close to expiring. Check this post’s schedule.",
  already_reserved: "This clip already has a slot on that account.",
  draft_needs_review: "Clips that need a person to watch them first are held.",
  render_failed: "One or more clips could not be rendered.",
  no_final_clips: "There were no eligible finished clips.",
  visibility_mismatch: "YouTube did not apply the visibility you approved. Check the video in YouTube Studio.",
  quota_exhausted: "YouTube’s upload limit is reached. Clipr will try again later.",
  youtube_limit: "YouTube’s limit left no room in time, so Clipr left out what did not fit. The other posts go on.",
  upload_unconfirmed: "The YouTube upload could not be confirmed. Check YouTube Studio before posting it again.",
  no_candidates: "Clipr found no eligible clips.",
  unconfirmed_publication: "Instagram gave no clear answer, so Clipr does not know whether this Reel is public. The next Reels wait.",
  reel_unconfirmed: "Instagram’s answer did not match this Reel. The next Reels wait.",
  missing_operation: "Clipr stopped while it was posting this Reel. The next Reels wait.",
  processing_timeout: "Instagram took too long with this Reel. The next Reels wait.",
  provider_reference_mismatch: "Instagram’s answer did not match this Reel. The next Reels wait.",
  container_unconfirmed: "Instagram did not confirm the private upload. Nothing is public. The next Reels wait.",
  invalid_reel: "Clipr held this clip back from Instagram. Nothing is public. The next Reels wait.",
  reel_not_accepted: "Clipr held this clip back from Instagram.",
  invalid_short: "YouTube does not take this file as a Short. Nothing is public. The next Shorts wait.",
  already_posted: "Instagram says that the first try is already public, so Clipr did not post it again.",
  not_published: "Instagram says that this Reel was never posted. Its private upload has expired.",
  owner_confirmed: "You confirmed that this Reel is on Instagram.",
  owner_not_posted: "You said that this Reel is not on Instagram.",
  retry_limit: "Instagram could not be reached after several tries. This Reel was left out.",
  provider_rejected: "Instagram refused this Reel.",
};
const stateLabel = value => stateLabels[value] || humanize(value);
const humanize = value => value.replaceAll("_", " ").replace(/^./u, char => char.toUpperCase());
const why = value => reasons[value] || humanize(value);
const time = value => value ? `${formatSlot(value)} IST` : "—";

function Reel({ item, mutate }) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(""), [text, setText] = useState(""), [blank, setBlank] = useState(false), [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [editVersion, setEditVersion] = useState(null);
  const [question, setQuestion] = useState(null);
  const youtube = item.platform === "youtube";
  const say = text => forPlatform(text, item.platform);
  const permalink = youtube ? shortLink(item.link) : reelPermalink(item.link);
  const answer = action => mutate.send(`/reels/${item.id}/answer`, { action, version: item.version, confirmed: action !== "check" })
    .then(sent => { if (sent) setQuestion(null); });
  return <li className="queue-reel">
    <div className="pub-row"><strong>Clip {item.clip_number} · {youtube ? "YouTube Short" : "Instagram Reel"}</strong>
      <span>{item.in_flight && item.state !== "needs_review" ? "Publishing request in flight" : item.reason === "youtube_limit" ? "Left out" : stateLabel(item.state)}</span></div>
    <dl className="queue-times">
      <div><dt>Planned</dt><dd>{time(item.scheduled_at)}</dd></div>
      <div><dt>Published</dt><dd>{time(item.published_at)}</dd></div>
      {item.retain_until && !["published", "failed", "cancelled"].includes(item.state) &&
        <div><dt>Private copy expires</dt><dd>{time(item.retain_until)}</dd></div>}
      {item.next_attempt && item.state === "retrying" && <div><dt>Next attempt</dt><dd>{time(item.next_attempt)}</dd></div>}
    </dl>
    {item.reason && <p className="pub-reason">{say(why(item.reason))}</p>}
    {item.actions?.length > 0 && <div className="queue-question">
      {item.actions.includes("posted") && <p>{youtube ? "Look at your channel in YouTube Studio. Is this Short there with the right visibility?"
        : "Look at your Instagram profile. Is this Reel there?"}</p>}
      {question && item.actions.includes(question) ? <>
        <p>{say(answers[question].confirm)}</p>
        <div className="pub-actions">
          <button type="button" className="project-button" disabled={mutate.busy} onClick={() => answer(question)}>Confirm: {say(answers[question].label)}</button>
          <button type="button" className="project-button subtle" disabled={mutate.busy} onClick={() => setQuestion(null)}>Go back</button>
        </div></>
        : <div className="pub-actions">{["posted", "missing", "repost", "check", "cancel"].filter(action => item.actions.includes(action)).map(action =>
          <button key={action} type="button" className="project-button subtle" disabled={mutate.busy}
            onClick={() => answers[action].confirm ? setQuestion(action) : answer(action)}>{say(answers[action].label)}</button>)}</div>}
    </div>}
    {item.repeats?.length > 0 && <div className="pub-reason queue-repeat">The same moment is also in another post:
      <ul>{item.repeats.map(post => <li key={post.sequence + ":" + post.clip_number}>{say(similarText(post, formatSlot))}</li>)}</ul></div>}
    {youtube ? <><p><strong>{item.metadata.text.title}</strong> · {humanize(item.metadata.visibility)}</p>
      <p className="queue-caption">{item.metadata.text.description || "No description"}</p></>
      : <p className="queue-caption">{item.metadata.without_caption ? "No caption" : item.metadata.reel_caption}</p>}
    {permalink && <a className="project-back" href={permalink} target="_blank" rel="noreferrer">{youtube ? "Open posted Short ↗" : "Open posted Reel ↗"}</a>}
    {!editing && item.editable && <div className="pub-actions"><button type="button" className="project-button subtle"
      disabled={mutate.busy} onClick={() => {
        const words = youtube ? item.metadata.text.description : item.metadata.reel_caption;
        setTitle(youtube ? item.metadata.text.title : ""); setText(words); setBlank(!words); setConfirmed(false); setError("");
        setEditVersion(item.version); setEditing(true);
      }}>{youtube ? "Edit title and description" : "Edit future caption"}</button></div>}
    {editing && <form onSubmit={async event => {
      event.preventDefault();
      if (!confirmed || !item.editable || item.version !== editVersion) return;
      let metadata;
      const wrong = youtube && (titleProblem(title) || (!blank && !fitsDescription(text) && "Shorten the text to fit a YouTube description."));
      if (wrong) { setError(wrong); return; }
      try { metadata = reelCaption(blank ? "" : text, blank); }
      catch (issue) { setError(youtube ? issue.message.replaceAll("Reel caption", "description").replace("a caption", "a description") : issue.message); return; }
      if (await mutate.send(`/reels/${item.id}`, { version: editVersion, metadata, ...(youtube && { title }), confirmed: true })) setEditing(false);
    }}>
      <fieldset disabled={mutate.busy || !item.editable || item.version !== editVersion}>
        <legend className="queue-edit-title">Edit clip {item.clip_number} {youtube ? "Short" : "caption"}</legend>
        {youtube && <label>YouTube title<input name="edit-title" value={title}
          onChange={event => { setTitle(event.target.value); setConfirmed(false); setError(""); }} /></label>}
        <ReelCaptionFields text={text} blank={blank} {...(youtube && { label: "YouTube description", blankLabel: "Post without a description" })} onText={value => { setText(value); setConfirmed(false); setError(""); }}
          onBlank={value => { setBlank(value); setConfirmed(false); setError(""); }} />
        <label className="pub-check"><input type="checkbox" checked={confirmed}
          onChange={event => setConfirmed(event.target.checked)} />{youtube ? "Approve this text for the Short." : "Approve this caption for the public Reel."}</label>
        <button type="submit" className="project-button" disabled={!confirmed}>{youtube ? "Save approved text" : "Save approved caption"}</button>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {(!item.editable || item.version !== editVersion) && <p role="alert">{say("The Reel changed.")} Close this edit to check its latest status.</p>}
      <div className="pub-actions"><button type="button" className="project-button subtle" onClick={() => setEditing(false)}>Close edit</button></div>
    </form>}
  </li>;
}

function AttachOriginal({ mutate, part }) {
  const [asset, setAsset] = useState(null), [rights, setRights] = useState(false), [uploading, setUploading] = useState(false);
  return <form className="queue-attach" onSubmit={event => {
    event.preventDefault();
    if (asset && rights && !uploading) mutate.send("/original", { asset_id: asset, rights_confirmed: true });
  }}>
    {part && <p>Attach a file with only {part} of the video.</p>}
    <VideoUpload purpose="source" assetId={asset} automatic waitForConsent disabled={mutate.busy}
      onBusy={setUploading} onChange={value => { setAsset(value); setRights(false); }} />
    <label className="pub-check"><input type="checkbox" checked={rights} disabled={!asset || uploading || mutate.busy}
      onChange={event => setRights(event.target.checked)} />I have the rights to publish clips from this original.</label>
    <button type="submit" className="project-button subtle" disabled={!asset || !rights || uploading || mutate.busy}>Attach original</button>
  </form>;
}

function Entry({ entry, refresh }) {
  const { clip, receipt, position, processing_state, stage, processing_reason, reels, reel_state, reel_actions, holds } = entry;
  const { sequence, project_id, job_id } = receipt, source = clip ? null : entrySource(receipt);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [confirm, setConfirm] = useState(null);
  const locked = useRef(false);
  const ownerActions = {
    async send(path, body, method = "POST") {
      if (locked.current) return false;
      locked.current = true;
      setBusy(true);
      setError("");
      try {
        await instagramApi(`queue/${sequence}${path}`, { method, body });
        setConfirm(null);
        return true;
      } catch (issue) {
        setError(issue.message);
        return false;
      } finally {
        locked.current = false;
        setBusy(false);
        refresh();
      }
    },
    busy,
  };
  const published = reels.filter(reel => reel.state === "published").length;
  const next = nextPosts(reels, time);
  const waiting = ["waiting", "waiting_storage", "waiting_capacity", "needs_original"].includes(receipt.state);
  return <article className="queue-entry" aria-labelledby={`queue-link-${sequence}`}>
    <header className="queue-entry-header">
      <h2 id={`queue-link-${sequence}`}>{clip ? "Clip" : "Link"} #{sequence}</h2>
      {clip ? <span className="queue-clip-title">{clip.title}</span>
        : <span className="queue-source">{source.name} · {source.url
          ? <a className="project-back" href={source.url} rel="noreferrer" target="_blank">{source.label} ↗</a> : source.label}</span>}
      <RouteLink className="project-back" href={projectHref(project_id, clip ? { jobId: clip.source_job_id } : job_id ? { jobId: job_id } : { draftView: true })}>
        {job_id ? "Open clips" : "Open project"}
      </RouteLink>
    </header>
    <div className="queue-tracks">
      <section>
        <h3>{clip ? "Copy of the clip" : "Clip processing"}</h3>
        <p className="queue-status">{clip && processing_state === "completed" ? "Ready" : stateLabel(processing_state)}</p>
        {source && <p>{source.part ? `Only ${source.part} of the video` : "The whole video"}</p>}
        {position != null && <p>Position {position} in the processing queue</p>}
        {stage && ["running", "stopping", "failed"].includes(processing_state) && <p>{stageLabels[stage] || humanize(stage)}</p>}
        {clip ? <p>Clip {clip.clip_number}, posted by you after it was finished</p> : <p>Up to {entry.max_clips} {entry.max_clips === 1 ? "clip" : "clips"} · Subtitles {entry.subtitles ? "on" : "off"}</p>}
        {processing_reason && <p className="pub-reason">{why(processing_reason)}</p>}
        {receipt.state === "needs_original" && entry.account_connected && <AttachOriginal mutate={ownerActions} part={source?.part} />}
        {waiting && <button className="project-button subtle" type="button" disabled={busy}
          onClick={() => setConfirm("link")}>Cancel waiting link</button>}
      </section>
      <section>
        <h3>{[receipt.consent.account && "Instagram Reels", receipt.consent.youtube && "YouTube Shorts"].filter(Boolean).join(" and ")}</h3>
        <p className="queue-status">{stateLabel(reel_state)}</p>
        <p>{published} published{next && ` · ${next}`}</p>
        {!entry.account_connected && <p className="pub-reason">Reconnect the original account.
          {receipt.consent.account && <>{" "}<a className="project-back" href="/api/v1/publishing/instagram/setup">Instagram setup</a></>}
          {receipt.consent.youtube && <>{" "}<a className="project-back" href="/api/v1/publishing/youtube/setup">YouTube setup</a></>}</p>}
        <details><summary>{Array.isArray(receipt.consent.metadata) ? "Approved clip captions" : clip ? "Approved caption" : "Approved link caption"}</summary>
          {Array.isArray(receipt.consent.metadata)
            ? <NumberedCaptions captions={receipt.consent.metadata} />
            : <p className="queue-caption">{captionText(receipt.consent.metadata)}</p>}
        </details>
        {hasWritten(receipt.consent.metadata) && reel_state === "pending" && <p>Clipr writes the captions when the clips are finished. They appear here, and you can change each one until it goes out. The first can go out at once, so pause the posts if you want to read it first.</p>}
        {holds.map(reason => <p className="pub-reason" key={reason}>{why(reason)}</p>)}
        <div className="pub-actions">
          {reel_actions.includes("pause") && <button type="button" className="project-button subtle" disabled={busy}
            onClick={() => ownerActions.send("/reels", { action: "pause" })}>Pause posts</button>}
          {reel_actions.includes("resume") && <button type="button" className="project-button subtle" disabled={busy}
            onClick={() => ownerActions.send("/reels", { action: "resume" })}>Resume posts</button>}
          {reel_actions.includes("cancel") && <button type="button" className="project-button subtle" disabled={busy}
            onClick={() => setConfirm("reels")}>Cancel pending posts</button>}
        </div>
      </section>
    </div>
    {confirm && <div className="project-notice">
      <p>{confirm === "link" ? "Cancel this waiting link and its future posts?"
        : `Cancel pending posts for this ${clip ? "clip" : "link"}? Clip processing can continue. Published posts stay up. Requests in flight may still publish.`}</p>
      <div className="pub-actions">
        <button className="project-button" type="button" disabled={busy} onClick={() => confirm === "link"
          ? ownerActions.send("", undefined, "DELETE") : ownerActions.send("/reels", { action: "cancel" })}>Confirm cancellation</button>
        <button className="project-button subtle" type="button" onClick={() => setConfirm(null)}>Go back</button>
      </div>
    </div>}
    {busy && <p role="status">Saving queue change…</p>}
    {error && <p role="alert">{error}</p>}
    {reels.length > 0 && <ol className="queue-reels" aria-label="Post slots">
      {reels.map(item => <Reel key={item.id} item={item} mutate={ownerActions} />)}
    </ol>}
  </article>;
}

function QueueList({ before, showBefore, publicPosting }) {
  const { data, loading, error, issue, refresh } = useRead(signal => ownerRead(() =>
    instagramApi(before ? `overview/before/${before}` : "overview", { signal, contract: "InstagramQueueStatus[]" }), signal));
  useEffect(() => {
    if (error || !data) return;
    const interval = setInterval(() => { if (!document.hidden) refresh(); }, 5000);
    return () => clearInterval(interval);
  }, [data?.length, error, refresh]);
  const limit = publicPosting && data && youtubeLimit(data, time);
  const renewal = issue?.status === 401 || issue?.status === 403;
  return <>
    <div className="pub-row queue-toolbar">
      <p>{publicPosting ? "Posts go out at least one hour apart on each account." : "Public sending is off."} Times use India time (IST).</p>
      <button type="button" className="project-button subtle" disabled={loading} onClick={refresh}>
        {renewal ? "Renew owner session" : "Refresh queue"}</button>
    </div>
    {loading && !data && <p role="status">Opening the owner queue…</p>}
    {error && <p role="alert">{error}</p>}
    {!renewal && limit && <p className="queue-limit" role="status">{limit}</p>}
    {!renewal && data && (data.length ? <div className="queue-entries">{data.map(entry =>
      <Entry key={entry.receipt.sequence} entry={entry} refresh={refresh} />)}</div>
      : <p>{before ? "No older links." : "Nothing is queued yet."}</p>)}
    <div className="pub-actions">
      {before && <button type="button" className="project-button subtle" onClick={() => showBefore(null)}>Latest links</button>}
      {!renewal && data?.length === 100 && <button type="button" className="project-button subtle"
        onClick={() => showBefore(data.at(-1).receipt.sequence)}>Older links</button>}
    </div>
  </>;
}

export default function InstagramQueuePage({ capabilities }) {
  const [before, showBefore] = useState(null);
  return <section className="pub instagram-queue">
    <header className="pub-row queue-heading">
      <h1>Posting queue</h1>
      <RouteLink className="project-button" href={newProjectHref("clips")}>Add another link</RouteLink>
    </header>
    {capabilities.data?.instagram_queue ? <QueueList key={before} before={before} showBefore={showBefore}
      publicPosting={capabilities.data.instagram_public_posting} />
      : capabilities.error ? <div role="alert"><p>{capabilities.error}</p>
        <button className="project-button" type="button" onClick={capabilities.refresh}>Check availability</button></div>
      : !capabilities.data ? <p role="status">Checking queue availability…</p>
      : <p>The posting queue is disabled on this server.</p>}
  </section>;
}
