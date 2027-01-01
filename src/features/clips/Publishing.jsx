import { useEffect, useId, useMemo, useRef, useState } from "react";
import { onReturn, retryDelay, worthRetrying } from "../../connection.js";
import { useRead } from "../../hooks/useRead.js";
import { RouteLink } from "../projects/RouteLink.jsx";
import { captionText, chosenCaption, cleanHashtags, entrySource, hasWritten, instagramApi, keepHashtags, lastHashtags, ownerRead, queueDestinations, queueMissing } from "./instagramQueue.js";
import { formatSlot, fromIndia, previewSlots, publishingApi, readMetadata, toIndia } from "./publishing.js";
import "./publishing.css";

const labels = { youtube: "YouTube Shorts", instagram: "Instagram Reels" };
const words = code => code.replaceAll("_", " ").replace(/^./u, c => c.toUpperCase());
const reasons = {
  metadata_required: "Review and approve the text before this post can start.",
  account_unavailable: "Reconnect the original account to continue.",
  already_reserved: "This file was already scheduled for this account.",
  draft_needs_review: "Needs a person to watch it first, so it was not queued.",
  staged_media_expired: "The private copy expired.",
  unconfirmed_publication: "Waiting for confirmation. Check status before taking further action.",
};

export function ReelCaptionFields({ text, blank, onText, onBlank, number, label = "Reel caption", blankLabel = "Post without a caption", placeholder }) {
  const captionId = useId();
  return <>
    <label htmlFor={captionId}>{number ? `Clip ${number} caption` : label}</label>
    <textarea id={captionId} name="reel_caption" data-caption={number || 1} rows={number ? 3 : 4} value={text} disabled={blank} placeholder={blank ? undefined : placeholder}
      onChange={event => onText(event.target.value)} />
    <label className="pub-check"><input type="checkbox" checked={blank}
      onChange={event => onBlank(event.target.checked)} />{number ? `Post clip ${number} without a caption` : blankLabel}</label>
  </>;
}

/** The owner's hashtags for every post of one form. `children` says what is wrong with them. */
export function HashtagField({ value, onChange, invalid, several, children }) {
  const noteId = useId();
  return <div className="pub-hashtags">
    <label>Hashtags (optional)<input name="hashtags" value={value} placeholder="gaming, valorant" autoCapitalize="none" autoComplete="off" spellCheck={false}
      aria-describedby={noteId} aria-invalid={invalid || undefined} onChange={event => onChange(event.target.value)}
      onBlur={() => { if (cleanHashtags(value) !== value) onChange(cleanHashtags(value)); }} /></label>
    <p id={noteId}>Up to five in one post. They go below {several ? "every caption, also below those you type" : "the caption"}. A post without a caption gets none.</p>
    {children}
  </div>;
}

/** What YouTube asks about every Short. */
export function ShortFields({ short, onChange, lacks, hint }) {
  return <div className="pub-fields">
    <label>YouTube visibility<select name="post-visibility" value={short.visibility} onChange={event => onChange({ visibility: event.target.value })}>
      <option value="public">Public</option><option value="unlisted">Unlisted</option><option value="private">Private</option>
    </select></label>
    <div><label>Made for kids?<select name="post-kids" aria-invalid={lacks("[name=post-kids]") || undefined} value={short.kids} onChange={event => onChange({ kids: event.target.value })}>
      <option disabled value="">Choose an answer</option><option value="no">No</option><option value="yes">Yes</option>
    </select></label>{hint("[name=post-kids]")}</div>
    <div><label>Realistic altered or synthetic media?<select name="post-synthetic" aria-invalid={lacks("[name=post-synthetic]") || undefined} value={short.synthetic}
      onChange={event => onChange({ synthetic: event.target.value })}>
      <option disabled value="">Choose an answer</option><option value="no">No</option><option value="yes">Yes</option>
    </select></label>{hint("[name=post-synthetic]")}</div>
  </div>;
}

/** `source` is the video and `site` its name. `problem` is what the rest of the form still lacks, and `onPoint` goes there. */
export function InstagramQueueOptions({ source, site, maxClips, confirmed, onConfirm, disabled, problem, onPoint, onConsent }) {
  const accounts = useRead(signal => ownerRead(() => instagramApi("accounts", { signal }), signal));
  const instagramAccount = accounts.data?.find(item => item.platform === "instagram");
  const channel = accounts.data?.find(item => item.platform === "youtube");
  const [destination, setDestination] = useState("instagram");
  const [short, setShort] = useState({ visibility: "public", kids: "", synthetic: "" });
  const toInstagram = destination !== "youtube", toYouTube = destination !== "instagram";
  const chosen = [toInstagram && instagramAccount, toYouTube && channel].filter(Boolean);
  const connected = chosen.length === Number(toInstagram) + Number(toYouTube);
  const accountKey = [destination, ...chosen.map(item => item.account_id)].join(" ");
  const [rights, setRights] = useState(false);
  const [separate, setSeparate] = useState(false);
  const [drafts, setDrafts] = useState([]);
  const numbered = separate && maxClips > 1;
  // Different captions are written by Clipr unless the owner says otherwise. One caption for all clips is always typed.
  const [byClipr, setByClipr] = useState(null), canWrite = numbered || maxClips === 1, writes = canWrite && (byClipr ?? numbered);
  const [tags, setTags] = useState(lastHashtags), hashtags = cleanHashtags(tags);
  const captions = useMemo(() => Array.from({ length: numbered ? maxClips : 1 }, (_, index) =>
    chosenCaption(drafts[index], { byClipr: writes, toYouTube, hashtags, number: numbered ? index + 1 : undefined })), [drafts, numbered, maxClips, toYouTube, writes, hashtags]);
  const hashtagError = captions.find(item => item.hashtagError)?.hashtagError;
  const missing = queueMissing({ loading: accounts.loading, error: accounts.error, destination, instagram: instagramAccount, youtube: channel, short, captions, rights });
  const captioned = captions.every(item => item.metadata);
  const later = captions.filter(item => item.metadata && hasWritten(item.metadata)).length;
  const box = useRef(null);
  // Nothing is said before the first try. After that the next missing answer is named beside its field.
  const [asked, setAsked] = useState(false), [unticked, setUnticked] = useState(false);
  const [withdrawn, setWithdrawn] = useState(false), [cleared, setCleared] = useState("");
  const approved = useRef(false);
  useEffect(() => {
    if (confirmed) { approved.current = true; setWithdrawn(false); setUnticked(false); }
    else if (approved.current) { approved.current = false; setWithdrawn(true); }
  }, [confirmed]);
  function goTo(find) {
    const field = box.current?.querySelector(find);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  }
  function ready() {
    if (problem) { onPoint(problem); return false; }
    if (missing) { setAsked(true); goTo(missing.find); return false; }
    return true;
  }
  const lacks = find => asked && !problem && missing?.find === find;
  const hint = find => lacks(find) && <p className="pub-missing" role="alert">{missing.text}</p>;
  function updateShort(patch) {
    onConfirm(false);
    setShort(previous => ({ ...previous, ...patch }));
  }
  function updateCaption(index, patch) {
    setDrafts(previous => {
      const next = [...previous];
      next[index] = { ...next[index], ...patch };
      return next;
    });
  }
  const [downloadConfirmed, confirmDownload] = useState(false);
  const [approvedAccount, approveAccount] = useState(null);
  const before = useRef({ source, destination });
  useEffect(() => {
    const last = before.current, another = last.source !== source;
    before.current = { source, destination };
    if (rights) setCleared(another ? "You changed the link, so confirm this again." : last.destination !== destination
      ? "You changed where to post, so confirm this again." : "The posting accounts were checked again, so confirm this again.");
    onConfirm(false);
    setRights(false);
    if (another) confirmDownload(false); // The permission is for one video, wherever its clips go.
  }, [accountKey, source]);
  useEffect(() => {
    if (!confirmed || missing || !connected || approvedAccount !== accountKey || accounts.loading || accounts.error) {
      onConsent(null);
      return;
    }
    onConsent({ ...queueDestinations(destination, instagramAccount, channel, short), rights_confirmed: true,
      confirmed: true, interval_minutes: 60, metadata: numbered ? captions.map(item => item.metadata) : captions[0].metadata,
      ...(downloadConfirmed && { download_confirmed: true }) });
  }, [confirmed, approvedAccount, accounts.loading, accounts.error, accountKey, connected, short, Boolean(missing), captions, numbered, downloadConfirmed, onConsent]);
  return <fieldset className="pub pub-settings" disabled={disabled} ref={box}>
    <legend>Posting settings</legend>
    <div className="pub-row">
      <strong>{chosen.length ? chosen.map(item => item.display_name).join(" · ") : "Posting accounts"}</strong>
      <button type="button" name="refresh-accounts" className="project-button subtle" aria-disabled={accounts.loading || undefined}
        onClick={() => { if (!accounts.loading) { onConfirm(false); accounts.refresh(); } }}>Refresh accounts</button>
    </div>
    {hint("[name=refresh-accounts]")}
    {accounts.loading && <p role="status">Checking the owner session and posting accounts…</p>}
    {accounts.error && <p role="alert">{accounts.error}</p>}
    {accounts.data && toInstagram && !instagramAccount && <p>Connect Instagram to queue Reels. <a className="project-back" href="/api/v1/publishing/instagram/setup">Connect Instagram</a></p>}
    <label>Destination<select name="post-destination" value={destination} onChange={event => { onConfirm(false); setDestination(event.target.value); }}>
      <option value="instagram">Instagram Reels only</option>
      <option value="youtube" disabled={!channel}>YouTube Shorts only</option>
      <option value="both" disabled={!channel}>Instagram Reels and YouTube Shorts</option>
    </select></label>
    {hint("[name=post-destination]")}
    {accounts.data && !channel && <p>To post Shorts, <a className="project-back" href="/api/v1/publishing/youtube/setup">connect
      your YouTube channel</a>, then refresh the accounts.</p>}
    {toYouTube && <ShortFields short={short} onChange={updateShort} lacks={lacks} hint={hint} />}
    <p>{toInstagram && "Public Reels · "}one hour apart on each account</p>
    {toYouTube && <p>Each Short uses its clip’s own title. The caption and the hashtags become its description.</p>}
    {maxClips > 1 && <label className="pub-check"><input type="checkbox" checked={numbered}
      onChange={event => setSeparate(event.target.checked)} />Use a different caption for each clip</label>}
    {maxClips > 1 && <p>{numbered
      ? "Each caption goes with its clip number. If a clip is skipped, its caption is skipped too."
      : "All clips from this link will use the same caption. Tick the box to let Clipr write one for each clip."}</p>}
    {canWrite && <label className="pub-check"><input type="checkbox" name="clipr-writes" checked={writes}
      onChange={event => setByClipr(event.target.checked)} />{numbered ? "Let Clipr write the captions" : "Let Clipr write the caption"}</label>}
    {writes && <p>Clipr writes {numbered ? "each caption from its clip’s title when that clip" : "it from the clip’s title when the clip"} is finished, so
      the text does not exist yet. You can read and change it in the posting queue until the clip goes out.
      {numbered ? " Type a caption below to use your own words for that clip." : " Type a caption below to use your own words."}</p>}
    {captions.map(({ text, blank, error, metadata }, index) =>
      <div key={index} className={numbered ? "queue-numbered-caption" : undefined}>
        <ReelCaptionFields number={numbered ? index + 1 : undefined} text={text} blank={blank} placeholder={writes ? "Written by Clipr" : undefined}
          onText={text => updateCaption(index, { text })} onBlank={blank => updateCaption(index, { blank })} />
        {hint(`[data-caption='${index + 1}']`) || (error && <p role="alert">{error}</p>)}
      </div>)}
    <HashtagField value={tags} onChange={setTags} several={maxClips > 1} invalid={Boolean(hashtagError)}>
      {hint("[name=hashtags]") || (hashtagError && <p role="alert">{hashtagError}</p>)}
    </HashtagField>
    {!numbered && captioned && <CaptionPreview caption={captions[0].metadata} />}
    {numbered && captioned && <details className="queue-caption-preview">
      <summary>Preview all {maxClips} captions</summary>
      <NumberedCaptions captions={captions.map(item => item.metadata)} />
    </details>}
    <label className="pub-check"><input type="checkbox" name="post-rights" checked={rights}
      onChange={event => { setCleared(""); setRights(event.target.checked); }} />
      I have the rights to publish clips from this original.</label>
    {cleared && !rights ? <p className="pub-missing" role="status">{cleared}</p> : hint("[name=post-rights]")}
    <label className="pub-check"><input type="checkbox" checked={downloadConfirmed}
      onChange={event => confirmDownload(event.target.checked)} />
      Clipr has permission to download this video directly from {site ?? "its site"}.</label>
    {!downloadConfirmed && <p>Without this, the link waits in the queue until you attach your original.</p>}
    <label className="pub-check"><input type="checkbox" name="confirmed" checked={confirmed}
      onChange={event => {
        if (!event.target.checked) { approved.current = false; onConfirm(false); }
        else if (ready()) { approveAccount(accountKey); onConfirm(true); }
      }} />
      {later ? later === captions.length ? `Approve that Clipr writes the ${numbered ? "captions" : "caption"} later, and this posting schedule.`
        : "Approve these captions, those that Clipr writes later, and this posting schedule."
        : numbered ? "Approve these captions and posting schedule." : "Approve this caption and posting schedule."}</label>
    {!confirmed && (unticked ? <p className="pub-missing" role="alert">Tick this box to approve, then add the link to the queue.</p>
      : withdrawn && <p className="pub-missing" role="status">Something changed after you approved. Check it and approve again.</p>)}
    <button type="submit" className="project-button" onClick={event => {
      if (ready() && confirmed) { keepHashtags(hashtags); return; }
      event.preventDefault();
      if (!problem && !missing) { setUnticked(true); goTo("[name=confirmed]"); }
    }}>Add to queue</button>
  </fieldset>;
}

export function CaptionPreview({ caption }) {
  return <div className="queue-caption-preview" aria-label="Caption preview" role="region">
    <strong>Caption preview</strong>
    <p className="queue-caption">{captionText(caption)}</p>
  </div>;
}

export function NumberedCaptions({ captions }) {
  return captions.map((caption, index) => <div key={index}>
    <strong>Clip {index + 1}</strong>
    <p className="queue-caption">{captionText(caption)}</p>
  </div>);
}

export function InstagramReceipt({ receipt, onAnother }) {
  const { name, part } = entrySource(receipt);
  return <section className="pub project-notice queue-receipt" aria-labelledby="queue-receipt">
    <h2 id="queue-receipt" tabIndex={-1} ref={heading => heading?.focus()}>Link #{receipt.sequence} queued</h2>
    <p>{name} video, {part ? `only ${part}` : "the whole of it"}</p>
    <p>{receipt.state === "needs_original"
      ? "Attach your original in the posting queue to start processing."
      : "You can close this tab. Check the posting queue for processing and post status."}</p>
    <div className="pub-actions">
      <RouteLink className="project-button" href="/publishing">View posting queue</RouteLink>
      <button className="project-button subtle" type="button" onClick={onAnother}>Add another link</button>
    </div>
  </section>;
}

function Declaration({ name, children, value }) {
  return <label>{children}<select required name={name} defaultValue={value == null ? "" : value ? "yes" : "no"}>
    <option disabled value="">Choose an answer</option><option value="no">No</option><option value="yes">Yes</option>
  </select></label>;
}

function Metadata({ youtube, instagram, initial }) {
  return <div className="pub-fields">
    {youtube && <>
      <label className="pub-wide">YouTube title<input name="title" maxLength={100} required defaultValue={initial?.text.title} /></label>
      <label className="pub-wide">YouTube description<textarea name="description" rows={2} maxLength={5000}
        defaultValue={initial?.text.description} /></label>
      <label>YouTube visibility<select name="visibility" defaultValue={initial?.visibility || "private"}>
        <option value="private">Private</option><option value="unlisted">Unlisted</option><option value="public">Public</option>
      </select></label>
      <Declaration name="kids" value={initial?.made_for_kids}>Made for kids?</Declaration>
    </>}
    {instagram && <label className="pub-wide">Reel caption · public<textarea rows={2} name="reel_caption" maxLength={2200}
      defaultValue={initial?.text.reel_caption} /></label>}
    <label>Language code<input name="language" defaultValue={initial?.text.language || "en"} pattern="[a-z]{2,3}(-[A-Z]{2})?" required /></label>
    <Declaration name="synthetic" value={initial?.contains_synthetic_media}>Realistic altered or synthetic media?</Declaration>
  </div>;
}

export function PublishingOptions({ draft, disabled, confirmed, onConfirm }) {
  const { data, error, loading, refresh } = useRead(signal => publishingApi("accounts", null, signal));
  const [selected, select] = useState({ youtube: true, instagram: true });
  const [start, setStart] = useState(""), [gap, setGap] = useState("60"), [review, setReview] = useState(true);
  const slots = previewSlots(start, gap, draft.max_clips);
  const platforms = Object.keys(labels).filter(key => data?.some(account => account.platform === key));
  const chosen = platforms.filter(key => selected[key]);
  return <fieldset className="pub pub-settings" disabled={disabled}>
    <legend>Publishing simulation</legend>
    <div className="pub-row"><strong>Connected accounts</strong><button type="button" className="project-button subtle"
      onClick={() => { onConfirm(false); refresh(); }} disabled={loading}>Refresh accounts</button></div>
    {error && <p role="alert">{error}</p>}
    {loading ? <p role="status">Checking accounts…</p> : !platforms.length ? <p>No simulated accounts connected.</p> :
      <div className="pub-fields">{platforms.map(key => {
        const account = data.find(a => a.platform === key);
        return <label className="pub-check pub-destination" key={key}>
          <input type="checkbox" name={key} value={account.account_id} checked={selected[key]}
            onChange={event => select({ ...selected, [key]: event.target.checked })} />
          <span><strong>{labels[key]}</strong><small>{account.display_name} · {account.account_id}</small></span>
        </label>;
      })}</div>}
    <div className="pub-fields">
      <label>Earliest start · India time<input type="datetime-local" name="start" value={start} onChange={e => setStart(e.target.value)} />
        <small>Leave blank to start when ready.</small></label>
      <label>Interval in minutes<input type="number" name="interval" required list="pub-gaps" min="1" max="1440"
        value={gap} onChange={e => setGap(e.target.value)} />
        <datalist id="pub-gaps"><option value="30" /><option value="60">Every hour</option><option value="120" /></datalist>
        <small>{gap === "60" ? "Every hour" : "Same gap on each account"}</small></label>
    </div>
    <ol className="pub-slots" aria-label="Estimated posting times">{slots.map((slot, index) =>
      <li key={index}><small>Clip {index + 1}</small>{slot}</li>)}</ol>
    <p>Estimates in IST. Existing posts or late processing can shift these slots. Private copies expire within 48 hours of rendering.</p>
    {chosen.length > 0 && <>
      <label className="pub-check"><input type="checkbox" name="review" checked={review} onChange={e => setReview(e.target.checked)} />
        Review each post first</label>
      <p>{review ? "Start with this text. Each post waits for your approval on the results page."
        : "Every eligible clip will use this exact text and visibility without further review."}</p>
      <Metadata youtube={chosen.includes("youtube")} instagram={chosen.includes("instagram")} />
      <p>Source · {draft.source_asset_id ? "Attached original" : draft.url ? "Look up the matching original" : "Choose a video above"}
        {draft.url && " · " + draft.url}</p>
      <label className="pub-check"><input type="checkbox" name="rights" required />
        I have permission to publish this original and all included footage.</label>
      <label className="pub-check"><input type="checkbox" name="confirmed" required checked={confirmed}
        onChange={e => onConfirm(e.target.checked)} />
        I approve {review ? "preparing" : "simulating publication of"} all eligible clips for the selected accounts
        with this schedule and these settings.{chosen.includes("instagram") && " Reels are public."}</label>
    </>}
    <button className="project-button" type="submit" disabled={loading || !!error || !chosen.length || !confirmed}>
      {review ? "Find clips for review" : "Find clips and schedule"}</button>
  </fieldset>;
}

export function usePublishingStatus(jobId) {
  const [status, setStatus] = useState(null), [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const generation = useRef(0);
  function refresh(updated) {
    generation.current++;
    if (updated) setStatus({ ...updated, jobId });
    setReload(value => value + 1);
  }
  useEffect(() => {
    if (!jobId) return;
    const version = ++generation.current;
    let timeout, failures = 0;
    async function load() {
      clearTimeout(timeout);
      try {
        const data = await publishingApi("jobs/" + jobId);
        if (version !== generation.current) return;
        failures = 0;
        setError("");
        setStatus({ ...data, jobId });
        if (data.active && (data.pending || data.deliveries.some(item => !["published", "failed", "cancelled"].includes(item.state)))) {
          timeout = setTimeout(load, 5000);
        }
      } catch (issue) {
        if (version !== generation.current) return;
        setError(issue.message);
        failures += 1;
        if (worthRetrying(issue)) timeout = setTimeout(load, retryDelay(failures));
      }
    }
    const stop = onReturn(() => { if (failures) load(); });
    load();
    return () => { stop(); generation.current++; clearTimeout(timeout); };
  }, [jobId, reload]);
  return { data: status?.jobId === jobId ? status : null, error, refresh };
}

export function PublishingSummary({ status }) {
  const { data, error, refresh } = status;
  if (!error && !data?.active) return null;
  return <section className="pub pub-summary">
    <div className="pub-row"><strong>Simulation · India time</strong>
      <button type="button" className="project-button subtle" onClick={() => refresh()}>Refresh status</button></div>
    {error && <p role="alert">{error}</p>}
    {data?.paused && <p>Publishing is paused for all accounts.</p>}
    {data?.pending && <p>Waiting for the schedule.</p>}
    <p>Posts use the original exports. Later clip edits won’t replace them. Cancelling never deletes an existing post.</p>
    {data?.holds.map((hold, i) => <p key={i}>{hold.clip_number && `Clip ${hold.clip_number} · `}
      {hold.account && labels[hold.account.platform] + " · "}{reasons[hold.reason] || words(hold.reason)}</p>)}
  </section>;
}

const actions = { edit: "Edit post", pause: "Pause", resume: "Resume", reschedule: "Reschedule",
  reconcile: "Check outcome", cancel: "Cancel post" };
function Delivery({ item, jobId, refresh }) {
  const [mode, setMode] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const youtube = item.platform === "youtube";
  async function change(action, form) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const body = { action, version: item.version };
      if (action === "edit") {
        body.metadata = readMetadata(form, youtube, !youtube);
        body.confirmed = form.has("confirmed");
      }
      if (action === "reschedule") body.scheduled_at = fromIndia(form.get("start"));
      const updated = await publishingApi("jobs/" + jobId + "/" + item.id, body);
      refresh(updated);
      setMode("");
    } catch (issue) { setError(issue.message); refresh(); }
    finally { setBusy(false); lock.current = false; }
  }
  return <section className="pub pub-delivery" aria-label={labels[item.platform]}>
    <div className="pub-row"><strong>{labels[item.platform]}</strong><b>{words(item.state)}</b></div>
    <small>{item.account_id} · {item.metadata.visibility} · simulation</small>
    <p>{item.published_at ? "Published " + formatSlot(item.published_at)
      : (["cancelled", "failed"].includes(item.state) ? "Original slot " : "Scheduled ") + formatSlot(item.scheduled_at)} IST</p>
    {item.next_attempt && !["paused", "cancelled"].includes(item.state) && <p>Next attempt {formatSlot(item.next_attempt)} IST</p>}
    {item.in_flight ? <p>Request sent. Waiting for confirmation.</p> : item.preparing && <p>Preparing privately…</p>}
    {item.reason && <p className="pub-reason">{reasons[item.reason] || words(item.reason)}</p>}
    {item.link && <a href={item.link} className="project-back" target="_blank" rel="noreferrer">Simulated post link ↗</a>}
    {item.approved && !mode && <details><summary>Approved text</summary>
      {youtube ? <><strong>{item.metadata.text.title}</strong><p>{item.metadata.text.description}</p></>
        : <p>{item.metadata.text.reel_caption || "No caption"}</p>}</details>}
    {item.retain_until && item.actions.length > 0 && <small>File expires {formatSlot(item.retain_until)} IST</small>}
    {!mode && <div className="pub-actions">{Object.keys(actions).filter(action => item.actions.includes(action)).map(action =>
      <button key={action} type="button" className={"project-button" + (action === "edit" ? "" : " subtle")} disabled={busy}
        onClick={() => ["edit", "reschedule", "cancel"].includes(action) ? setMode(action) : change(action)}>
        {action === "edit" && !item.approved ? "Review post" : actions[action]}</button>)}</div>}
    {mode && <form onChange={event => {
      if (mode === "edit" && event.target.name !== "confirmed") event.currentTarget.elements.confirmed.checked = false;
    }} onSubmit={event => { event.preventDefault(); change(mode, new FormData(event.currentTarget)); }}>
      {mode === "edit" && <>
        <Metadata youtube={youtube} instagram={!youtube} initial={item.metadata} />
        <label className="pub-check"><input type="checkbox" required name="confirmed" />I approve this text and visibility.</label>
      </>}
      {mode === "reschedule" && <label>New time in IST<input name="start" type="datetime-local" defaultValue={toIndia(item.scheduled_at)} required />
        <small>Later posts on this account may move to keep the gap.</small></label>}
      {mode === "cancel" && <p>Cancel only this post? Any private draft will remain.</p>}
      <div className="pub-actions"><button className="project-button" type="submit" disabled={busy}>
        {mode === "edit" ? "Approve post" : mode === "cancel" ? "Confirm cancellation" : "Save time"}</button>
        <button className="project-button subtle" type="button" disabled={busy} onClick={() => setMode("")}>Go back</button></div>
    </form>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function ClipDeliveries({ status, assetId }) {
  const items = status?.data?.deliveries?.filter(item => item.asset_id === assetId);
  if (!items?.length) return null;
  return <div className="pub-deliveries">{items.map(item =>
    <Delivery key={item.version} item={item} jobId={status.data.jobId} refresh={status.refresh} />)}</div>;
}
