import { useRef, useState } from "react";
import { styles as s } from "../../ui/styles.js";
import { JobFeedback } from "../../components/JobFeedback.jsx";
import { ProcessingView } from "../../components/ProcessingView.jsx";
import { SubmissionFeedback } from "../../components/SubmissionFeedback.jsx";
import { JobError } from "../../components/JobError.jsx";
import { VoiceSelect } from "../../components/VoiceSelect.jsx";
import { VideoPlayer } from "../../components/VideoPlayer.jsx";
import { TEMPLATES } from "./templates.js";
import { VideoUpload } from "../../components/VideoUpload.jsx";
import { JobDetails } from "../../components/JobDetails.jsx";

const SHORT_STEPS = [
  { id: "script", label: "Writing AI script" },
  { id: "narration", label: "Generating voice & captions" },
  { id: "render", label: "Composing final short" },
];

export function ShortsCreator({ workspace, feedback, disabled, onSubmit, onReset, onEditDraft }) {
  const { template, topic, voice, background_asset_id: backgroundId } = workspace.draft;
  const [uploading, setUploading] = useState(false);
  const [voiceReady, setVoiceReady] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const backgroundInput = useRef(null);

  const { job, submitting, client, setError } = feedback;
  const handleCreate = event => {
    event.preventDefault();
    setAttempted(true);
    if (!topic.trim()) { setError("Please enter a topic"); return; }
    if (!backgroundId) { setError("Please upload a background video"); backgroundInput.current?.focus(); return; }
    if (!uploading && voiceReady) onSubmit();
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
          {/* Template Picker */}
          <fieldset>
          <legend style={s.sectionTitle}>Choose a template</legend>
          <div style={s.templateGrid} className="template-grid">
            {TEMPLATES.map(t => (
              <button key={t.id} type="button" className="template-choice" aria-label={t.label} aria-describedby={`template-${t.id}-description`} aria-pressed={template === t.id}
                style={{ ...s.templateCard, ...(template === t.id ? s.templateCardActive : {}) }}
                onClick={() => workspace.client.edit({ draft: { template: t.id } })}>
                <div style={s.templateEmoji} aria-hidden="true">{t.emoji}</div>
                <div style={s.templateLabel}>{t.label}</div>
                <div style={s.templateDesc} id={`template-${t.id}-description`}>{t.desc}</div>
                <span className="template-selection" aria-hidden="true">{template === t.id ? "✓ Selected" : ""}</span>
              </button>
            ))}
          </div>
          </fieldset>

          {/* Topic Input */}
          <label style={s.sectionTitle} htmlFor="short-topic">Topic or script</label>
          <textarea
            style={s.textarea}
            id="short-topic" required aria-describedby="short-topic-help"
            maxLength={20000}
            rows={template === "custom" ? 5 : 2}
            placeholder={
              template === "reddit_story" ? "e.g. My neighbour was stealing my packages for months..." :
              template === "random_facts" ? "e.g. The ocean, Black holes, Ancient Rome..." :
              template === "motivational" ? "e.g. Waking up early, Discipline over motivation..." :
              template === "news_summary" ? "Paste the information you want to summarize..." :
              "Paste your script here, or just describe what you want..."
            }
            value={topic}
            onChange={e => workspace.client.edit({ draft: { topic: e.target.value } })}
          />
          <p id="short-topic-help" className="job-muted">Review the generated script and check any factual claims before sharing.</p>

          {/* Voice + Background row */}
          <div style={s.optionsRow} className="creation-options">
            <div style={s.optionGroup}>
              <VoiceSelect value={voice} onChange={voice => workspace.client.edit({ draft: { voice } })} onAvailabilityChange={setVoiceReady} />
            </div>

            <div style={s.optionGroup}>
              <VideoUpload purpose="background" assetId={backgroundId} inputRef={backgroundInput} invalid={attempted && !backgroundId}
                onChange={background_asset_id => {
                  workspace.client.edit({ draft: { background_asset_id } });
                  if (feedback.error === "Please upload a background video") setError("");
                }} onBusy={setUploading} />
              <div style={s.uploadHint}>Choose a video background. Short backgrounds repeat to cover the narration.</div>
            </div>
          </div>

          <SubmissionFeedback {...feedback} />

          <button style={{ ...s.btnPrimary, width: "100%", fontSize: "18px", padding: "18px" }} type="submit" disabled={disabled || uploading || !voiceReady}>
            {submitting ? "SUBMITTING…" : "🎬 CREATE SHORT →"}
          </button>
        </form>
      )}
      <JobDetails {...feedback} steps={SHORT_STEPS} />

      {isProcessing && (
        <ProcessingView job={job}
          steps={SHORT_STEPS}
          showScript={job.script}
        />
      )}

      {isError && <JobError job={job} steps={SHORT_STEPS} onReset={onEditDraft} />}

      {isDone && (
        <div style={s.doneSection}>
          <div style={s.doneTitle}>🎬 YOUR SAVED SHORT</div>

          {job.script && (
            <div style={s.scriptBox}>
              <div style={s.metaLabel}>GENERATED SCRIPT</div>
              <div style={s.scriptText}>{job.script}</div>
            </div>
          )}

          <VideoPlayer job={job} title="Video preview" downloadName="clipr_short.mp4" downloadLabel="↓ DOWNLOAD SHORT" onEditDraft={onEditDraft} />
          <div style={s.doneActions}>
            <button style={s.btnOutline} onClick={reset}>← CREATE ANOTHER</button>
          </div>
        </div>
      )}
    </div>
  );
}
