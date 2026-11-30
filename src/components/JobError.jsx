import { styles as s } from "../ui/styles.js";
import { stageName } from "../jobPresentation.js";

export function JobError({ job, steps, onReset }) {
  return (
    <div style={s.errorSection} role="alert">
      <div style={s.errorTitle}>{job.stage ? `Step failed · ${stageName(job.stage, steps)}` : "Processing failed"}</div>
      <div style={{ ...s.errorMsg, color: "#b0b0b0" }}>{job.error || job.message}</div>
      <p className="job-muted">Your input and completed earlier steps are saved.</p>
      <button style={s.btnPrimary} onClick={onReset}>RETURN TO INPUT</button>
    </div>
  );
}
