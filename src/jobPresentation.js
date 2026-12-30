export const stageName = (name, steps = []) =>
  steps.find(step => step.id === name)?.label || name.replaceAll("_", " ").replace(/^./u, char => char.toUpperCase());

export const resultMessage = job => (job.message || "")
  .replace(/\b(\d+) clips ready\./gu, (_, count) => count + (count === "1" ? " clip created." : " clips created."))
  .replace(/\b(\d+) clips failed\./gu, (_, count) => count + (count === "1" ? " clip failed." : " clips failed."));

export const displayTime = value => value
  ? new Date(value).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" })
  : "";

export const money = (microunits, currency) => currency + " " +
  (microunits / 1000000).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 6 });

const capacityLabels = { render: "video rendering", provider: "a provider slot", import: "media import", cache: "saved media preparation" };

// ChatGPT either names the time its limit resets, or Clipr asks again now and then.
export const retryLabel = job => job.chatgpt_wait === "reset" ? "Continues" : job.chatgpt_wait ? "Asks again" : "Retry scheduled for";

const limitReached = stage => stage.attempts.at(-1)?.error?.code === "provider_usage_limit";

export function processingTitle(job) {
  if (job.cancel_requested_at) return "STOPPING";
  if (job.chatgpt_wait) return "WAITING FOR CHATGPT";
  if (job.retry_at) return "RETRY SCHEDULED";
  if (job.waiting_for === "storage") return "WAITING FOR SPACE";
  if (job.waiting_for) return "WAITING FOR CAPACITY";
  return job.status === "pending" ? "QUEUED" : "WORKING ON IT";
}

export function stageStatus(stage, record, job) {
  if (stage.state === "completed") return { label: "Complete · saved", tone: "complete", marker: "✓" };
  if (stage.state === "failed" && record.state === "partial" && stage.artifact_ids.length) {
    // Older workers attached selection limits to successful render attempts.
    if (stage.name === "render" && record.kind === "clip_extraction" && job?.failures?.length === 0 &&
        job.clips?.length === stage.artifact_ids.length && record.errors?.length &&
        record.errors.every(error => error.stage === "model" || error.stage === "selection")) {
      return { label: "Clips saved", tone: "complete", marker: "✓" };
    }
    return { label: "Partial result", tone: "attention", marker: "!" };
  }
  if (stage.state === "waiting_retry" && limitReached(stage)) return { label: "Waiting for ChatGPT", tone: "attention", marker: "…" };
  if (stage.state === "waiting_retry") return { label: "Retry scheduled", tone: "attention", marker: "↻" };
  if (stage.state === "running") {
    if (record.cancel_requested_at) return { label: "Stopping", tone: "attention", marker: "…" };
    if (record.waiting_for) return { label: "Waiting for " + capacityLabels[record.waiting_for], tone: "attention", marker: "…" };
    return { label: "Processing", tone: "active", marker: "●" };
  }
  const labels = { pending: "Not started", failed: "Failed", cancelled: "Cancelled", skipped: "Skipped" };
  return { label: labels[stage.state], tone: stage.state === "failed" ? "attention" : "quiet", marker: stage.state === "failed" ? "!" : "·" };
}

export const eventNames = { queued: "Queued", claimed: "Started", completed: "Saved", failed: "Failed",
  recovered: "Recovered after interruption", waiting: "Waiting for capacity", resumed: "Resumed",
  cancel_requested: "Cancellation requested", cancelled: "Cancelled", retry_scheduled: "Retry scheduled",
  retry_requested: "Retry requested", model_repair: "Checking the suggested result again" };

export function usageSummary(usage) {
  return {
    reported: money(usage.known_cost_microunits, usage.currency),
    reserved: money(usage.held_cost_microunits, usage.currency),
    pending: usage.calls.filter(call => call.outcome === "pending").length,
    unknown: usage.calls.filter(call => call.outcome === "unknown").length,
    complete: usage.cost_complete,
  };
}
