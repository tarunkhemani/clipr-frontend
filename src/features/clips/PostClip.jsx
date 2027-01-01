import { useEffect, useRef, useState } from "react";
import { useRead } from "../../hooks/useRead.js";
import { newSubmissionId } from "../../submissionIdentity.js";
import { RouteLink } from "../projects/RouteLink.jsx";
import { chosenCaption, cleanHashtags, instagramApi, keepHashtags, lastHashtags, ownerRead, queueDestinations } from "./instagramQueue.js";
import { answersFor, forPlatform, notReady, placeProblem, placesOf, postMissing, similarText, startTitle } from "./clipPosts.js";
import { CaptionPreview, HashtagField, ReelCaptionFields, ShortFields } from "./Publishing.jsx";
import { formatSlot } from "./publishing.js";
import "./publishing.css";

const names = { instagram: "Instagram", youtube: "YouTube" };
const captionLabels = { instagram: "Reel caption", youtube: "YouTube description", both: "Reel caption and YouTube description" };

/** Post one finished clip, after looking at it. The queue spaces the posts on each account an hour apart. */
export function PostClip({ clip, job, publicPosting }) {
  const [open, setOpen] = useState(false), [receipt, setReceipt] = useState(null);
  const done = useRef(null);
  useEffect(() => { if (receipt) done.current?.focus(); }, [receipt]);
  if (receipt) return <section className="pub post-clip">
    <p ref={done} tabIndex={-1} role="status"><strong>Clip {clip.clip_number} is in your posting queue</strong> as #{receipt.sequence}, for{" "}
      {[receipt.consent.account && "Instagram", receipt.consent.youtube && "YouTube Shorts"].filter(Boolean).join(" and ")}.
      You can cancel it there until it is posted.</p>
    <div className="pub-actions"><RouteLink className="project-button" href="/publishing">View posting queue</RouteLink></div>
  </section>;
  return <section className="pub post-clip">
    {!open ? <button type="button" className="project-button" onClick={() => setOpen(true)}>Post this clip…</button>
      : <PostForm clip={clip} job={job} publicPosting={publicPosting} onDone={setReceipt} onClose={() => setOpen(false)} />}
  </section>;
}

function Repeats({ place, similar, children }) {
  return <div className="post-repeat" role="alert">
    <strong>You already have this moment on {names[place]} or in the queue</strong>
    <ul>{similar.map(post => <li key={post.sequence + ":" + post.clip_number}>{forPlatform(similarText(post, formatSlot), place)}
      {post.link && <> <a className="project-back" href={post.link} target="_blank" rel="noreferrer">Open ↗</a></>}</li>)}</ul>
    {children}
  </div>;
}

function PostForm({ clip, job, publicPosting, onDone, onClose }) {
  const path = `clips/${job.job_id}/${clip.asset_id}`;
  const { data, loading, error, refresh } = useRead(signal => ownerRead(async () => {
    const [accounts, check] = await Promise.all([instagramApi("accounts", { signal }),
      instagramApi(path + "/accounts", { signal, contract: "ClipPostCheck" })]);
    return { instagram: accounts.find(item => item.platform === "instagram"), youtube: accounts.find(item => item.platform === "youtube"), check };
  }, signal));
  const [chosen, setChosen] = useState(null), [short, setShort] = useState({ visibility: "public", kids: "", synthetic: "" });
  const [title, setTitle] = useState(() => startTitle(clip.title)), [text, setText] = useState(clip.title || ""), [blank, setBlank] = useState(false), [tags, setTags] = useState(lastHashtags);
  const [rights, setRights] = useState(false), [approval, setApproval] = useState(null), [again, setAgain] = useState({});
  // Nothing is said before the first try. After that the next missing answer is named beside its field.
  const [asked, setAsked] = useState(false), [unticked, setUnticked] = useState(false), [withdrawn, setWithdrawn] = useState(false), [cleared, setCleared] = useState(false);
  const [busy, setBusy] = useState(false), [issue, setIssue] = useState("");
  const locked = useRef(false), submission = useRef(null), box = useRef(null);
  const { check, instagram, youtube } = data ?? {};
  const destination = chosen ?? (!instagram && youtube ? "youtube" : "instagram"), places = placesOf(destination);
  const toInstagram = destination !== "youtube", toYouTube = destination !== "instagram";
  const unready = check && notReady(check);
  // A clip without a title starts with an empty text, and then the hashtags can go out alone.
  const hashtags = cleanHashtags(tags), caption = chosenCaption({ text, blank }, { toYouTube, hashtags, alone: true });
  const missing = check && !unready && postMissing({ check, loading, destination, instagram, youtube, short, title, again, captions: [caption], rights });
  // The approval counts only for the version of the clip that was on the screen.
  const approved = Boolean(check) && approval === check.media_asset_id;
  const slots = check ? places.map(place => Date.parse(answersFor(check, place).next_slot)).filter(Number.isFinite) : [];
  const slot = Math.max(...slots);

  function change(set) {
    return value => {
      set(value);
      if (approval) setWithdrawn(true);
      setApproval(null); setIssue("");
    };
  }
  const updateShort = change(patch => setShort(previous => ({ ...previous, ...patch })));
  const chooseDestination = change(value => {
    setChosen(value);
    if (rights) { setRights(false); setCleared(true); }
  });
  function goTo(find) {
    const field = box.current?.querySelector(find);
    field?.focus({ preventScroll: true });
    field?.scrollIntoView({ block: "center" });
  }
  function ready() {
    if (!missing) return true;
    setAsked(true); goTo(missing.find);
    return false;
  }
  const lacks = find => asked && missing?.find === find;
  const hint = find => lacks(find) && <p className="pub-missing" role="alert">{missing.text}</p>;

  async function submit(event) {
    event.preventDefault();
    if (locked.current || !ready()) return;
    if (!approved) { setUnticked(true); goTo("[name=confirmed]"); return; }
    const seen = place => ({ similar_version: answersFor(check, place).similar_version, repeat_confirmed: answersFor(check, place).similar.length > 0 });
    const body = { media_asset_id: check.media_asset_id, ...(toInstagram && seen("instagram")), ...(toYouTube && { youtube: { title: startTitle(title), ...seen("youtube") } }),
      consent: { ...queueDestinations(destination, instagram, youtube, short), rights_confirmed: true, confirmed: true,
        interval_minutes: 60, metadata: caption.metadata } };
    // The same press again, after a lost answer, must find the same post.
    const content = JSON.stringify(body);
    if (submission.current?.content !== content) submission.current = { content, key: newSubmissionId() };
    locked.current = true;
    setBusy(true); setIssue("");
    try {
      const receipt = await instagramApi(path, { method: "POST", contract: "InstagramQueueReceipt",
        body: { ...body, idempotency_key: submission.current.key } });
      keepHashtags(hashtags);
      onDone(receipt);
    } catch (reason) {
      setIssue(reason.name === "TimeoutError" ? "Clipr did not answer in time. Press the button again. It will not post twice." : reason.message);
      if (["moment_already_posted", "clip_changed", "account_changed", "clip_not_postable"].includes(reason.code)) {
        setApproval(null); setWithdrawn(true);
        refresh();
      }
    } finally { locked.current = false; setBusy(false); }
  }

  return <form onSubmit={submit} noValidate ref={box} aria-label={`Post clip ${clip.clip_number}`}>
    <div className="pub-row"><strong>Post clip {clip.clip_number}</strong>
      <button type="button" className="project-button subtle" disabled={busy} onClick={onClose}>Close</button></div>
    {loading && !data && <p role="status">Checking your accounts and earlier posts…</p>}
    {error && <div role="alert"><p>{error}</p>
      <button type="button" className="project-button subtle" disabled={loading} onClick={refresh}>Try again</button></div>}
    {data && !instagram && <p>To post Reels, <a className="project-back" href="/api/v1/publishing/instagram/setup">connect Instagram</a>.</p>}
    {data && !youtube && <p>To post Shorts, <a className="project-back" href="/api/v1/publishing/youtube/setup">connect your YouTube channel</a>.</p>}
    {unready && <div role="alert"><p>{unready}</p>
      <button type="button" className="project-button subtle" disabled={loading} onClick={refresh}>Check again</button></div>}
    {data && (instagram || youtube) && !unready && <fieldset disabled={busy}>
      <label>Post to<select name="post-destination" value={destination} aria-invalid={lacks("[name=post-destination]") || undefined}
        onChange={event => chooseDestination(event.target.value)}>
        <option value="instagram" disabled={!instagram}>Instagram Reels only</option>
        <option value="youtube" disabled={!youtube}>YouTube Shorts only</option>
        <option value="both" disabled={!instagram || !youtube}>Instagram Reels and YouTube Shorts</option>
      </select></label>
      {hint("[name=post-destination]") || places.map(place => placeProblem(check, place) && <p key={place} className="pub-missing">{placeProblem(check, place)}</p>)}
      <p>{toInstagram && instagram && <>A public Reel on <strong className="post-account">{instagram.display_name}</strong></>}
        {toInstagram && toYouTube && " and "}
        {toYouTube && youtube && <>{toInstagram ? "a" : "A"}{short.visibility === "unlisted" ? "n" : ""} {short.visibility} Short on <strong className="post-account">{youtube.display_name}</strong></>}
        {slot > Date.now() + 60000
          ? `, about ${formatSlot(slot)} IST. Posts on one account go out an hour apart.` : ", as soon as it is ready."}
        {" "}It shows the version you see above.</p>
      {!publicPosting && <p className="pub-reason">Public sending is off on this server. The clip will wait in the queue.</p>}
      {places.map(place => {
        const { similar, similar_version } = answersFor(check, place);
        return similar.length > 0 && <Repeats key={place} place={place} similar={similar}>
          <label className="pub-check"><input type="checkbox" name={"again-" + place} checked={again[place] === similar_version}
            onChange={event => setAgain({ ...again, [place]: event.target.checked ? similar_version : null })} />Post it on {names[place]} a second time anyway.</label>
          {lacks(`[name=again-${place}]`) && <p className="pub-missing">{missing.text}</p>}
        </Repeats>;
      })}
      {toYouTube && <>
        <ShortFields short={short} onChange={updateShort} lacks={lacks} hint={hint} />
        <div className="post-title"><label>YouTube title<input name="post-title" value={title} aria-invalid={lacks("[name=post-title]") || undefined}
          onChange={event => change(setTitle)(event.target.value)} /></label>
          {hint("[name=post-title]")}</div>
      </>}
      <ReelCaptionFields label={captionLabels[destination]} text={text} blank={blank} onText={change(setText)} onBlank={change(setBlank)} />
      {hint("[data-caption='1']") || (caption.error && <p role="alert">{caption.error}</p>)}
      <HashtagField value={tags} onChange={value => cleanHashtags(value) === hashtags ? setTags(value) : change(setTags)(value)} invalid={Boolean(caption.hashtagError)}>
        {hint("[name=hashtags]") || (caption.hashtagError && <p role="alert">{caption.hashtagError}</p>)}
      </HashtagField>
      {caption.metadata && <CaptionPreview caption={caption.metadata} />}
      <label className="pub-check"><input type="checkbox" name="post-rights" checked={rights}
        onChange={event => { setCleared(false); setRights(event.target.checked); }} />
        I have the rights to publish this clip.</label>
      {cleared && !rights ? <p className="pub-missing" role="status">You changed where to post, so confirm this again.</p> : hint("[name=post-rights]")}
      <label className="pub-check"><input type="checkbox" name="confirmed" checked={approved} onChange={event => {
        setWithdrawn(false); setUnticked(false);
        if (!event.target.checked) setApproval(null);
        else if (ready()) setApproval(check.media_asset_id);
      }} />
        I watched this clip and approve it with this text.</label>
      {!approved && (unticked ? <p className="pub-missing" role="alert">Tick this box to approve, then add the clip to the queue.</p>
        : withdrawn && <p className="pub-missing" role="status">Something changed after you approved. Check it and approve again.</p>)}
      <button type="submit" className="project-button">{busy ? "Adding…" : "Add to posting queue"}</button>
    </fieldset>}
    {issue && <p role="alert">{issue}</p>}
  </form>;
}
