import { styles as s } from "../../ui/styles.js";
import { useRef, useState } from "react";
import { JobFeedback } from "../../components/JobFeedback.jsx";
import { ProcessingView } from "../../components/ProcessingView.jsx";
import { SubmissionFeedback } from "../../components/SubmissionFeedback.jsx";
import { JobError } from "../../components/JobError.jsx";
import { VoiceSelect } from "../../components/VoiceSelect.jsx";
import { VideoPlayer } from "../../components/VideoPlayer.jsx";
import { countWords } from "../../jobClient.js";
import { JobDetails } from "../../components/JobDetails.jsx";

const SCRIPT_STEPS = [
  { id: "narration", label: "Generating voice narration" },
  { id: "scene_planning", label: "Analyzing script into scenes" },
  { id: "render", label: "Sourcing visuals & composing video" },
];

export function ScriptToVideo({ workspace, feedback, disabled, onSubmit, onReset, onEditDraft }) {
  const { script, voice } = workspace.draft;
  const [voiceReady, setVoiceReady] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const scriptInput = useRef(null);

  const { job, submitting, client, setError } = feedback;
  const handleCreate = event => {
    event.preventDefault();
    setAttempted(true);
    if (countWords(script) < 20) { setError("Script too short — write at least 20 words"); scriptInput.current?.focus(); return; }
    if (voiceReady) onSubmit();
  };
  const reset = onReset;
  const isProcessing = job && (job.status === "pending" || job.status === "processing");
  const isDone = job && (job.status === "done" || job.status === "partial");
  const isError = job && job.status === "error";

  return (
    <div>
      <JobFeedback {...feedback} onReset={onEditDraft} />
      {!job && (
        <form className="creation-form" onSubmit={handleCreate}>
          <label style={s.sectionTitle} htmlFor="video-script">Your script</label>
          <textarea
            style={{ ...s.textarea, minHeight: "200px" }}
            id="video-script" ref={scriptInput} required aria-describedby="script-word-help" aria-invalid={attempted && countWords(script) < 20 || undefined}
            maxLength={20000}
            placeholder={`Write your script here...\n\nFictional example:\nOn a rainy afternoon, Mira opened a box of old postcards. One showed a lighthouse she had never visited. She packed a notebook, took the morning train, and began a small adventure of her own.`}
            value={script}
            onChange={e => {
              workspace.client.edit({ draft: { script: e.target.value } });
              if (countWords(e.target.value) >= 20 && feedback.error === "Script too short — write at least 20 words") setError("");
            }}
          />

          <p id="script-word-help" style={s.hint}>{countWords(script)} words · minimum 20</p>

          <div style={{ ...s.optionsRow, marginBottom: "24px" }} className="creation-options">
            <div style={s.optionGroup}>
              <VoiceSelect value={voice} onChange={voice => workspace.client.edit({ draft: { voice } })} onAvailabilityChange={setVoiceReady} />
            </div>
            <div style={s.optionGroup}>
              <div style={s.optionLabel}>HOW IT WORKS</div>
              <div style={{
                background: "#0f0f0f", border: "1px solid #1a1a1a",
                borderRadius: "4px", padding: "12px 16px",
                fontSize: "12px", color: "#b0b0b0",
                fontFamily: "'Courier New', monospace", lineHeight: 1.7
              }}>
                ① AI analyzes your script into scenes<br/>
                ② Prepares images or footage for each scene<br/>
                ③ Reports any assets that could not be created<br/>
                ④ Assembles with voice + captions
              </div>
            </div>
          </div>

          <SubmissionFeedback {...feedback} />

          <button
            style={{ ...s.btnPrimary, width: "100%", fontSize: "18px", padding: "18px" }}
            type="submit" disabled={disabled || !voiceReady}>
            {submitting ? "SUBMITTING…" : "🎬 CREATE VIDEO →"}
          </button>
        </form>
      )}
      <JobDetails {...feedback} steps={SCRIPT_STEPS} />

      {isProcessing && (
        <ProcessingView
          job={job}
          steps={SCRIPT_STEPS}
          showScript={job.script}
        />
      )}

      {isError && <JobError job={job} steps={SCRIPT_STEPS} onReset={onEditDraft} />}

      {isDone && (
        <div style={s.doneSection}>
          <div style={s.doneTitle}>🎬 YOUR SAVED VIDEO</div>
          {job.script && (
            <div style={s.scriptBox}>
              <div style={s.metaLabel}>YOUR SCRIPT</div>
              <div style={s.scriptText}>{job.script}</div>
            </div>
          )}
          <VideoPlayer job={job} title="Video preview" downloadName="clipr_script_video.mp4" downloadLabel="↓ DOWNLOAD VIDEO" onEditDraft={onEditDraft} />
          <div style={s.doneActions}>
            <button style={s.btnOutline} onClick={reset}>← CREATE ANOTHER</button>
          </div>
        </div>
      )}
    </div>
  );
}
