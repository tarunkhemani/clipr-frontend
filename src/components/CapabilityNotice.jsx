import { capabilityMessage } from "../api/capabilities.js";

export function CapabilityNotice({ capabilities, kind, job, uploaded }) {
  const message = capabilityMessage(capabilities.data, kind, job, uploaded);
  if (capabilities.loading && !capabilities.data) return <p className="job-muted" role="status">Checking video availability…</p>;
  if (!capabilities.error && !message) return null;
  return <div className="job-notice" role={capabilities.error ? "alert" : "status"}>
    <p>{capabilities.error || message}</p>
    {capabilities.error && <p>Your input stays in this project while the connection is restored.</p>}
    <button className="job-button" disabled={capabilities.loading} onClick={capabilities.refresh}>
      {capabilities.loading ? "Checking availability…" : capabilities.error ? "Retry checking availability" : "Check availability again"}
    </button>
  </div>;
}
