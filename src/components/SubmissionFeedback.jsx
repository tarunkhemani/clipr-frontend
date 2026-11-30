import { styles as s } from "../ui/styles.js";

export function SubmissionFeedback({ error, canRecover, canStartNew, submitting, client }) {
  return <>
    {error && <div role="alert" style={s.errorText}>{error}</div>}
    {canRecover && <button type="button" style={s.btnOutline} onClick={client.recoverSubmission} disabled={submitting}>CHECK SUBMISSION</button>}
    {canStartNew && <button type="button" style={s.btnOutline} onClick={client.reset} disabled={submitting}>START A NEW SUBMISSION</button>}
  </>;
}
