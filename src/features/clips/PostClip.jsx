import { useEffect, useRef, useState } from "react";
import { useRead } from "../../hooks/useRead.js";
import { newSubmissionId } from "../../submissionIdentity.js";
import { RouteLink } from "../projects/RouteLink.jsx";
import { instagramApi, ownerRead, reelCaption } from "./instagramQueue.js";
import { postProblem, similarText } from "./clipPosts.js";
import { ReelCaptionFields } from "./Publishing.jsx";
import { formatSlot } from "./publishing.js";
import "./publishing.css";

/** Post one finished clip, after looking at it. The queue spaces it an hour from the other Reels. */
export function PostClip({ clip, job, publicPosting }) {
  const [open, setOpen] = useState(false), [receipt, setReceipt] = useState(null);
  const done = useRef(null);
  useEffect(() => { if (receipt) done.current?.focus(); }, [receipt]);
  if (receipt) return <section className="pub post-clip">
    <p ref={done} tabIndex={-1} role="status"><strong>Clip {clip.clip_number} is in your Instagram queue</strong> as #{receipt.sequence}.
      You can cancel it there until it is posted.</p>
    <div className="pub-actions"><RouteLink className="project-button" href="/publishing">View Instagram queue</RouteLink></div>
  </section>;
  return <section className="pub post-clip">
    {!open ? <button type="button" className="project-button" onClick={() => setOpen(true)}>Post to Instagram…</button>
      : <PostForm clip={clip} job={job} publicPosting={publicPosting} onDone={setReceipt} onClose={() => setOpen(false)} />}
  </section>;
}

function PostForm({ clip, job, publicPosting, onDone, onClose }) {
  const path = `clips/${job.job_id}/${clip.asset_id}`;
  const { data, loading, error, refresh } = useRead(signal => ownerRead(async () => {
    const [accounts, check] = await Promise.all([instagramApi("accounts", { signal }),
      instagramApi(path, { signal, contract: "ClipPostCheck" })]);
    return { account: accounts.find(item => item.platform === "instagram"), check };
  }, signal));
  const [text, setText] = useState(clip.title || ""), [blank, setBlank] = useState(false);
  const [rights, setRights] = useState(false), [approval, setApproval] = useState(null), [again, setAgain] = useState(null);
  const [busy, setBusy] = useState(false), [issue, setIssue] = useState("");
  const locked = useRef(false), submission = useRef(null);
  const check = data?.check, account = data?.account;
  const problem = check && postProblem(check), similar = check?.similar ?? [];
  // Both confirmations count only for what was on the screen: this version of the clip, and this list.
  const approved = Boolean(check) && approval === check.media_asset_id;
  const repeat = !similar.length || again === check.similar_version;
  const change = set => value => { set(value); setApproval(null); setIssue(""); };

  async function submit(event) {
    event.preventDefault();
    if (locked.current || loading || !rights || !approved || !repeat) return;
    let metadata;
    try { metadata = reelCaption(blank ? "" : text, blank); }
    catch (reason) { setIssue(reason.message); return; }
    const body = { media_asset_id: check.media_asset_id, similar_version: check.similar_version, repeat_confirmed: similar.length > 0,
      consent: { account: { platform: "instagram", account_id: account.account_id }, rights_confirmed: true, confirmed: true,
        interval_minutes: 60, metadata } };
    // The same press again, after a lost answer, must find the same post.
    const content = JSON.stringify(body);
    if (submission.current?.content !== content) submission.current = { content, key: newSubmissionId() };
    locked.current = true;
    setBusy(true); setIssue("");
    try {
      onDone(await instagramApi(path, { method: "POST", contract: "InstagramQueueReceipt",
        body: { ...body, idempotency_key: submission.current.key } }));
    } catch (reason) {
      setIssue(reason.name === "TimeoutError" ? "Clipr did not answer in time. Press the button again. It will not post twice." : reason.message);
      if (["moment_already_posted", "clip_changed", "account_changed", "clip_not_postable"].includes(reason.code)) {
        setApproval(null);
        refresh();
      }
    } finally { locked.current = false; setBusy(false); }
  }

  return <form onSubmit={submit} aria-label={`Post clip ${clip.clip_number} to Instagram`}>
    <div className="pub-row"><strong>Post clip {clip.clip_number} to Instagram</strong>
      <button type="button" className="project-button subtle" disabled={busy} onClick={onClose}>Close</button></div>
    {loading && !data && <p role="status">Checking your account and earlier posts…</p>}
    {error && <div role="alert"><p>{error}</p>
      <button type="button" className="project-button subtle" disabled={loading} onClick={refresh}>Try again</button></div>}
    {data && !account && <p>Connect Instagram first. <a className="project-back" href="/api/v1/publishing/instagram/setup">Connect Instagram</a></p>}
    {problem && <div role="alert"><p>{problem}</p>
      <button type="button" className="project-button subtle" disabled={loading} onClick={refresh}>Check again</button></div>}
    {data && account && !problem && <>
      <p>A public Reel on <strong className="post-account">{account.display_name}</strong>
        {check.next_slot && Date.parse(check.next_slot) > Date.now() + 60000
          ? `, about ${formatSlot(check.next_slot)} IST. Reels go out an hour apart.` : ", as soon as it is ready."}
        {" "}It shows the version you see above.</p>
      {!publicPosting && <p className="pub-reason">Public sending is off on this server. The clip will wait in the queue.</p>}
      {similar.length > 0 && <div className="post-repeat" role="alert">
        <strong>You already have this moment on Instagram or in the queue</strong>
        <ul>{similar.map(post => <li key={post.sequence + ":" + post.clip_number}>{similarText(post, formatSlot)}
          {post.link && <> <a className="project-back" href={post.link} target="_blank" rel="noreferrer">Open ↗</a></>}</li>)}</ul>
        <label className="pub-check"><input type="checkbox" checked={repeat} disabled={busy}
          onChange={event => setAgain(event.target.checked ? check.similar_version : null)} />Post it a second time anyway.</label>
      </div>}
      <fieldset disabled={busy}>
        <ReelCaptionFields text={text} blank={blank} onText={change(setText)} onBlank={change(setBlank)} />
        <label className="pub-check"><input type="checkbox" checked={rights} onChange={event => setRights(event.target.checked)} />
          I have the rights to publish this clip.</label>
        <label className="pub-check"><input type="checkbox" checked={approved} onChange={event => setApproval(event.target.checked ? check.media_asset_id : null)} />
          I watched this clip and approve it with this caption.</label>
        <button type="submit" className="project-button" disabled={loading || !rights || !approved || !repeat}>
          {busy ? "Adding…" : "Add to Instagram queue"}</button>
      </fieldset>
    </>}
    {issue && <p role="alert">{issue}</p>}
  </form>;
}
