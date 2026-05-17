import { useState, useEffect, useRef } from "react";

const BACKEND_URL = "http://localhost:8000";

const TEMPLATES = [
  { id: "reddit_story", label: "Reddit Story", emoji: "🔴", desc: "First-person story with a twist" },
  { id: "random_facts", label: "Random Facts", emoji: "🤯", desc: "5 shocking facts about any topic" },
  { id: "motivational", label: "Motivational", emoji: "💪", desc: "Mindset shift that stops the scroll" },
  { id: "news_summary", label: "News Summary", emoji: "📰", desc: "Breaking news in 60 seconds" },
  { id: "custom", label: "Custom Script", emoji: "✍️", desc: "Your topic or script, AI polishes it" },
];

export default function App() {
  const [mode, setMode] = useState("clips"); // "clips" | "create"
  return (
    <div style={s.root}>
      <div style={s.grain} />
      <header style={s.header}>
        <div style={s.logo}>CLIPR</div>
        <div style={s.tagline}>Free AI video tools for creators</div>
        <div style={s.tabs}>
          <button style={{ ...s.tab, ...(mode === "clips" ? s.tabActive : {}) }} onClick={() => setMode("clips")}>
            ✂️ CLIP EXTRACTOR
          </button>
          <button style={{ ...s.tab, ...(mode === "create" ? s.tabActive : {}) }} onClick={() => setMode("create")}>
            🎬 AI SHORTS CREATOR
          </button>
        </div>
      </header>
      <main style={s.main}>
        {mode === "clips" ? <ClipExtractor /> : <ShortsCreator />}
      </main>
      <footer style={s.footer}>Free to use · No account needed · Powered by AI</footer>
    </div>
  );
}

// ─────────────────────────────────────────────
// MODE 1: CLIP EXTRACTOR
// ─────────────────────────────────────────────

function ClipExtractor() {
  const [url, setUrl] = useState("");
  const [jobId, setJobId] = useState(null);
  const [job, setJob] = useState(null);
  const [error, setError] = useState("");
  const pollRef = useRef(null);

  useEffect(() => {
    if (!jobId) return;
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/status/${jobId}`);
        const data = await res.json();
        setJob(data);
        if (data.status === "done" || data.status === "error") clearInterval(pollRef.current);
      } catch { clearInterval(pollRef.current); }
    }, 2000);
    return () => clearInterval(pollRef.current);
  }, [jobId]);

  const handleSubmit = async () => {
    if (!url.trim()) return;
    setError(""); setJob(null); setJobId(null);
    try {
      const res = await fetch(`${BACKEND_URL}/process`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ youtube_url: url.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed");
      setJobId(data.job_id); setJob(data);
    } catch (e) { setError(e.message); }
  };

  const reset = () => { setUrl(""); setJob(null); setJobId(null); setError(""); clearInterval(pollRef.current); };
  const isProcessing = job && (job.status === "pending" || job.status === "processing");
  const isDone = job && job.status === "done";
  const isError = job && job.status === "error";

  return (
    <div>
      {!job && (
        <div style={s.inputSection}>
          <div style={s.sectionTitle}>PASTE A YOUTUBE LINK</div>
          <div style={s.inputRow}>
            <input style={s.input} type="text" placeholder="https://youtube.com/watch?v=..."
              value={url} onChange={e => setUrl(e.target.value)} onKeyDown={e => e.key === "Enter" && handleSubmit()} />
            <button style={s.btnPrimary} onClick={handleSubmit}>FIND CLIPS →</button>
          </div>
          {error && <div style={s.errorText}>{error}</div>}
          <div style={s.hint}>Best with podcasts, interviews, and talks · 5–60 min videos</div>
        </div>
      )}

      {isProcessing && <ProcessingView job={job} steps={["Downloading video", "Transcribing audio", "AI finding viral moments", "Cutting & captioning clips"]} thresholds={[30, 55, 70, 100]} />}

      {isError && (
        <div style={s.errorSection}>
          <div style={s.errorTitle}>SOMETHING WENT WRONG</div>
          <div style={s.errorMsg}>{job.error}</div>
          <button style={s.btnPrimary} onClick={reset}>TRY AGAIN</button>
        </div>
      )}

      {isDone && (
        <div>
          <div style={s.resultsHeader}>
            <div>
              <div style={s.resultsTitle}>{job.clips.length} VIRAL CLIPS FOUND</div>
              <div style={s.resultsSub}>Sorted by viral potential score</div>
            </div>
            <button style={s.btnOutline} onClick={reset}>← NEW VIDEO</button>
          </div>
          <div style={s.clipsGrid}>
            {job.clips.map((clip, i) => <ClipCard key={clip.clip_number} clip={clip} index={i} />)}
          </div>
        </div>
      )}
    </div>
  );
}

function ClipCard({ clip, index }) {
  const scoreColor = clip.viral_score >= 8 ? "#c8f000" : clip.viral_score >= 6 ? "#ffa500" : "#fff";
  return (
    <div style={s.card}>
      <div style={s.cardTop}>
        <div style={s.clipNum}>CLIP {clip.clip_number}</div>
        <div style={{ ...s.scoreBadge, color: scoreColor, borderColor: scoreColor }}>{clip.viral_score}/10</div>
      </div>
      <div style={s.clipTitle}>{clip.title}</div>
      <div style={s.metaLabel}>OPENING HOOK</div>
      <div style={s.hookText}>"{clip.hook}"</div>
      <div style={s.metaLabel}>WHY IT'LL PERFORM</div>
      <div style={s.metaText}>{clip.why_viral}</div>
      <div style={s.cardBottom}>
        <div style={s.duration}>{clip.duration}s</div>
        <a href={`${BACKEND_URL}${clip.download_url}`} download={`clip_${clip.clip_number}.mp4`} style={s.dlBtn}>↓ DOWNLOAD</a>
      </div>
      <div style={s.scoreBar}><div style={{ ...s.scoreBarFill, width: `${(clip.viral_score / 10) * 100}%`, background: scoreColor }} /></div>
    </div>
  );
}

// ─────────────────────────────────────────────
// MODE 2: AI SHORTS CREATOR
// ─────────────────────────────────────────────

function ShortsCreator() {
  const [template, setTemplate] = useState("random_facts");
  const [topic, setTopic] = useState("");
  const [voice, setVoice] = useState("christopher");
  const [bgFile, setBgFile] = useState(null);
  const [jobId, setJobId] = useState(null);
  const [job, setJob] = useState(null);
  const [error, setError] = useState("");
  const [voices, setVoices] = useState([]);
  const pollRef = useRef(null);

  useEffect(() => {
    fetch(`${BACKEND_URL}/voices`).then(r => r.json()).then(setVoices).catch(() => {});
  }, []);

  useEffect(() => {
    if (!jobId) return;
    pollRef.current = setInterval(async () => {
      try {
        const res = await fetch(`${BACKEND_URL}/status/${jobId}`);
        const data = await res.json();
        setJob(data);
        if (data.status === "done" || data.status === "error") clearInterval(pollRef.current);
      } catch { clearInterval(pollRef.current); }
    }, 2000);
    return () => clearInterval(pollRef.current);
  }, [jobId]);

  const handleCreate = async () => {
    if (!topic.trim()) { setError("Please enter a topic"); return; }
    if (!bgFile) { setError("Please upload a background video"); return; }
    setError(""); setJob(null); setJobId(null);

    const formData = new FormData();
    formData.append("template", template);
    formData.append("topic", topic);
    formData.append("voice", voice);
    formData.append("background_video", bgFile);

    try {
      const res = await fetch(`${BACKEND_URL}/create-short`, { method: "POST", body: formData });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "Failed to start");
      setJobId(data.job_id); setJob(data);
    } catch (e) { setError(e.message); }
  };

  const reset = () => { setJob(null); setJobId(null); setError(""); clearInterval(pollRef.current); };
  const isProcessing = job && (job.status === "pending" || job.status === "processing");
  const isDone = job && job.status === "done";
  const isError = job && job.status === "error";

  return (
    <div>
      {!job && (
        <div>
          {/* Template Picker */}
          <div style={s.sectionTitle}>CHOOSE A TEMPLATE</div>
          <div style={s.templateGrid}>
            {TEMPLATES.map(t => (
              <button key={t.id} style={{ ...s.templateCard, ...(template === t.id ? s.templateCardActive : {}) }}
                onClick={() => setTemplate(t.id)}>
                <div style={s.templateEmoji}>{t.emoji}</div>
                <div style={s.templateLabel}>{t.label}</div>
                <div style={s.templateDesc}>{t.desc}</div>
              </button>
            ))}
          </div>

          {/* Topic Input */}
          <div style={s.sectionTitle}>
            {template === "custom" ? "YOUR TOPIC OR SCRIPT" : "WHAT'S YOUR TOPIC?"}
          </div>
          <textarea
            style={s.textarea}
            rows={template === "custom" ? 5 : 2}
            placeholder={
              template === "reddit_story" ? "e.g. My neighbour was stealing my packages for months..." :
              template === "random_facts" ? "e.g. The ocean, Black holes, Ancient Rome..." :
              template === "motivational" ? "e.g. Waking up early, Discipline over motivation..." :
              template === "news_summary" ? "e.g. Latest AI developments, Stock market crash..." :
              "Paste your script here, or just describe what you want..."
            }
            value={topic}
            onChange={e => setTopic(e.target.value)}
          />

          {/* Voice + Background row */}
          <div style={s.optionsRow}>
            <div style={s.optionGroup}>
              <div style={s.optionLabel}>VOICE</div>
              <select style={s.select} value={voice} onChange={e => setVoice(e.target.value)}>
                {voices.length > 0
                  ? voices.map(v => <option key={v.key} value={v.key}>{v.label}</option>)
                  : <option value="christopher">Christopher (Deep Male, US)</option>
                }
              </select>
            </div>

            <div style={s.optionGroup}>
              <div style={s.optionLabel}>BACKGROUND VIDEO</div>
              <label style={s.uploadLabel}>
                <input type="file" accept="video/*" style={{ display: "none" }}
                  onChange={e => setBgFile(e.target.files[0])} />
                {bgFile ? (
                  <span style={{ color: "#c8f000" }}>✓ {bgFile.name.length > 25 ? bgFile.name.slice(0, 25) + "..." : bgFile.name}</span>
                ) : (
                  <span>📁 Upload gameplay / background video</span>
                )}
              </label>
              <div style={s.uploadHint}>Minecraft, Subway Surfers, GTA — any loopable video works</div>
            </div>
          </div>

          {error && <div style={s.errorText}>{error}</div>}

          <button style={{ ...s.btnPrimary, width: "100%", fontSize: "18px", padding: "18px" }} onClick={handleCreate}>
            🎬 CREATE SHORT →
          </button>
        </div>
      )}

      {isProcessing && (
        <ProcessingView job={job}
          steps={["Writing AI script", "Generating voice", "Building captions", "Composing final short"]}
          thresholds={[30, 55, 70, 100]}
          showScript={job.script}
        />
      )}

      {isError && (
        <div style={s.errorSection}>
          <div style={s.errorTitle}>SOMETHING WENT WRONG</div>
          <div style={s.errorMsg}>{job.error}</div>
          <button style={s.btnPrimary} onClick={reset}>TRY AGAIN</button>
        </div>
      )}

      {isDone && (
        <div style={s.doneSection}>
          <div style={s.doneTitle}>🎬 YOUR SHORT IS READY</div>

          {job.script && (
            <div style={s.scriptBox}>
              <div style={s.metaLabel}>GENERATED SCRIPT</div>
              <div style={s.scriptText}>{job.script}</div>
            </div>
          )}

          <div style={s.doneActions}>
            <a href={`${BACKEND_URL}${job.download_url}`} download="clipr_short.mp4" style={{ ...s.btnPrimary, textDecoration: "none", display: "inline-block" }}>
              ↓ DOWNLOAD SHORT
            </a>
            <button style={s.btnOutline} onClick={reset}>← CREATE ANOTHER</button>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// SHARED: PROCESSING VIEW
// ─────────────────────────────────────────────

function ProcessingView({ job, steps, thresholds, showScript }) {
  return (
    <div style={s.processingSection}>
      <div style={s.processingTitle}>WORKING ON IT</div>
      <div style={s.progressOuter}>
        <div style={{ ...s.progressInner, width: `${job.progress}%` }} />
      </div>
      <div style={s.progressPct}>{job.progress}%</div>
      <div style={s.processingMsg}>{job.message}</div>
      <div style={s.steps}>
        {steps.map((label, i) => {
          const done = job.progress >= thresholds[i];
          const active = !done && job.progress >= (thresholds[i - 1] || 0);
          return (
            <div key={i} style={s.step}>
              <div style={{ ...s.stepDot, background: done || active ? "#c8f000" : "#333", boxShadow: active ? "0 0 12px #c8f000" : "none" }} />
              <div style={{ ...s.stepLabel, color: done || active ? "#fff" : "#555" }}>{label}</div>
              {done && <div style={{ color: "#c8f000", fontSize: "13px" }}>✓</div>}
            </div>
          );
        })}
      </div>
      {showScript && (
        <div style={{ ...s.scriptBox, marginTop: "32px" }}>
          <div style={s.metaLabel}>GENERATED SCRIPT</div>
          <div style={s.scriptText}>{showScript}</div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────
// STYLES
// ─────────────────────────────────────────────

const s = {
  root: { minHeight: "100vh", background: "#080808", color: "#fff", fontFamily: "'Bebas Neue', 'Arial Narrow', sans-serif", position: "relative" },
  grain: { position: "fixed", inset: 0, backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.04'/%3E%3C/svg%3E")`, backgroundRepeat: "repeat", backgroundSize: "200px", pointerEvents: "none", zIndex: 0 },
  header: { position: "relative", zIndex: 1, padding: "40px 48px 0", textAlign: "center" },
  logo: { fontSize: "clamp(56px, 10vw, 100px)", letterSpacing: "0.15em", color: "#c8f000", lineHeight: 1, textShadow: "0 0 80px rgba(200,240,0,0.3)" },
  tagline: { fontSize: "12px", letterSpacing: "0.3em", color: "#444", marginTop: "6px", fontFamily: "'Courier New', monospace" },
  tabs: { display: "flex", justifyContent: "center", gap: "2px", marginTop: "32px" },
  tab: { background: "#111", border: "1px solid #1a1a1a", color: "#555", padding: "12px 28px", fontSize: "14px", letterSpacing: "0.15em", cursor: "pointer", fontFamily: "'Bebas Neue', sans-serif", borderRadius: "3px", transition: "all 0.2s" },
  tabActive: { background: "#c8f000", color: "#000", border: "1px solid #c8f000" },
  main: { position: "relative", zIndex: 1, maxWidth: "860px", margin: "0 auto", padding: "48px 24px 60px" },
  footer: { position: "relative", zIndex: 1, textAlign: "center", padding: "32px", fontSize: "11px", letterSpacing: "0.3em", color: "#333", fontFamily: "'Courier New', monospace" },

  sectionTitle: { fontSize: "12px", letterSpacing: "0.4em", color: "#555", marginBottom: "16px", fontFamily: "'Courier New', monospace" },
  inputSection: { textAlign: "center" },
  inputRow: { display: "flex", gap: "10px", maxWidth: "700px", margin: "0 auto", flexWrap: "wrap", justifyContent: "center" },
  input: { flex: 1, minWidth: "260px", background: "#111", border: "1px solid #222", borderRadius: "4px", padding: "14px 18px", fontSize: "14px", color: "#fff", fontFamily: "'Courier New', monospace", outline: "none" },
  textarea: { width: "100%", background: "#111", border: "1px solid #222", borderRadius: "4px", padding: "14px 18px", fontSize: "14px", color: "#fff", fontFamily: "'Courier New', monospace", outline: "none", resize: "vertical", boxSizing: "border-box", lineHeight: 1.6, marginBottom: "24px" },
  hint: { marginTop: "16px", fontSize: "11px", color: "#444", letterSpacing: "0.2em", fontFamily: "'Courier New', monospace" },
  errorText: { color: "#ff5555", fontSize: "13px", marginTop: "12px", fontFamily: "'Courier New', monospace" },

  btnPrimary: { background: "#c8f000", color: "#000", border: "none", borderRadius: "4px", padding: "14px 28px", fontSize: "16px", letterSpacing: "0.15em", cursor: "pointer", fontFamily: "'Bebas Neue', sans-serif" },
  btnOutline: { background: "transparent", border: "1px solid #2a2a2a", color: "#555", padding: "12px 22px", fontSize: "14px", letterSpacing: "0.15em", cursor: "pointer", fontFamily: "'Bebas Neue', sans-serif", borderRadius: "4px" },

  templateGrid: { display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: "8px", marginBottom: "32px" },
  templateCard: { background: "#0f0f0f", border: "1px solid #1a1a1a", borderRadius: "6px", padding: "16px 12px", cursor: "pointer", textAlign: "center", fontFamily: "'Courier New', monospace", transition: "all 0.15s" },
  templateCardActive: { border: "1px solid #c8f000", background: "#141400" },
  templateEmoji: { fontSize: "28px", marginBottom: "8px" },
  templateLabel: { fontSize: "13px", color: "#fff", fontFamily: "'Bebas Neue', sans-serif", letterSpacing: "0.1em", marginBottom: "4px" },
  templateDesc: { fontSize: "10px", color: "#555", lineHeight: 1.4 },

  optionsRow: { display: "flex", gap: "16px", marginBottom: "24px", flexWrap: "wrap" },
  optionGroup: { flex: 1, minWidth: "240px" },
  optionLabel: { fontSize: "11px", letterSpacing: "0.3em", color: "#555", fontFamily: "'Courier New', monospace", marginBottom: "8px" },
  select: { width: "100%", background: "#111", border: "1px solid #222", borderRadius: "4px", padding: "12px 16px", fontSize: "13px", color: "#fff", fontFamily: "'Courier New', monospace", outline: "none" },
  uploadLabel: { display: "block", background: "#111", border: "1px dashed #333", borderRadius: "4px", padding: "12px 16px", fontSize: "13px", color: "#666", fontFamily: "'Courier New', monospace", cursor: "pointer", transition: "border-color 0.2s" },
  uploadHint: { fontSize: "10px", color: "#333", fontFamily: "'Courier New', monospace", marginTop: "6px", letterSpacing: "0.1em" },

  processingSection: { textAlign: "center", maxWidth: "520px", margin: "0 auto" },
  processingTitle: { fontSize: "clamp(28px, 5vw, 48px)", letterSpacing: "0.2em", color: "#c8f000", marginBottom: "36px" },
  progressOuter: { height: "3px", background: "#1a1a1a", borderRadius: "2px", overflow: "hidden", marginBottom: "10px" },
  progressInner: { height: "100%", background: "#c8f000", borderRadius: "2px", transition: "width 0.8s ease", boxShadow: "0 0 12px rgba(200,240,0,0.5)" },
  progressPct: { fontSize: "44px", color: "#c8f000", marginBottom: "6px" },
  processingMsg: { fontSize: "12px", color: "#555", fontFamily: "'Courier New', monospace", marginBottom: "40px", letterSpacing: "0.1em" },
  steps: { display: "flex", flexDirection: "column", gap: "14px", textAlign: "left", maxWidth: "300px", margin: "0 auto" },
  step: { display: "flex", alignItems: "center", gap: "12px" },
  stepDot: { width: "8px", height: "8px", borderRadius: "50%", flexShrink: 0, transition: "all 0.3s" },
  stepLabel: { fontSize: "12px", letterSpacing: "0.2em", fontFamily: "'Courier New', monospace", flex: 1, transition: "color 0.3s" },

  errorSection: { textAlign: "center" },
  errorTitle: { fontSize: "clamp(28px, 5vw, 48px)", color: "#ff5555", marginBottom: "14px", letterSpacing: "0.2em" },
  errorMsg: { color: "#666", fontFamily: "'Courier New', monospace", fontSize: "13px", marginBottom: "28px", lineHeight: 1.6 },

  resultsHeader: { display: "flex", justifyContent: "space-between", alignItems: "flex-end", marginBottom: "32px", flexWrap: "wrap", gap: "12px" },
  resultsTitle: { fontSize: "clamp(24px, 4vw, 40px)", color: "#c8f000", letterSpacing: "0.1em" },
  resultsSub: { fontSize: "11px", color: "#444", letterSpacing: "0.3em", fontFamily: "'Courier New', monospace", marginTop: "4px" },
  clipsGrid: { display: "flex", flexDirection: "column", gap: "2px" },
  card: { background: "#0f0f0f", border: "1px solid #1a1a1a", borderRadius: "4px", padding: "24px 28px" },
  cardTop: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" },
  clipNum: { fontSize: "11px", letterSpacing: "0.4em", color: "#444", fontFamily: "'Courier New', monospace" },
  scoreBadge: { fontSize: "13px", letterSpacing: "0.2em", border: "1px solid", padding: "3px 10px", borderRadius: "2px", fontFamily: "'Courier New', monospace" },
  clipTitle: { fontSize: "clamp(16px, 2.5vw, 24px)", letterSpacing: "0.05em", marginBottom: "16px" },
  metaLabel: { fontSize: "10px", letterSpacing: "0.4em", color: "#444", fontFamily: "'Courier New', monospace", marginBottom: "5px" },
  hookText: { fontSize: "13px", color: "#aaa", fontFamily: "'Courier New', monospace", fontStyle: "italic", marginBottom: "16px", borderLeft: "2px solid #222", paddingLeft: "12px", lineHeight: 1.5 },
  metaText: { fontSize: "12px", color: "#666", fontFamily: "'Courier New', monospace", marginBottom: "20px", lineHeight: 1.6 },
  cardBottom: { display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "14px" },
  duration: { fontSize: "11px", color: "#444", letterSpacing: "0.3em", fontFamily: "'Courier New', monospace" },
  dlBtn: { background: "#c8f000", color: "#000", padding: "9px 18px", fontSize: "13px", letterSpacing: "0.2em", textDecoration: "none", borderRadius: "3px", fontFamily: "'Bebas Neue', sans-serif" },
  scoreBar: { height: "2px", background: "#1a1a1a", borderRadius: "1px", overflow: "hidden" },
  scoreBarFill: { height: "100%", borderRadius: "1px", transition: "width 1s ease" },

  doneSection: { textAlign: "center" },
  doneTitle: { fontSize: "clamp(28px, 5vw, 52px)", color: "#c8f000", marginBottom: "32px", letterSpacing: "0.15em" },
  doneActions: { display: "flex", gap: "12px", justifyContent: "center", flexWrap: "wrap", marginTop: "28px" },

  scriptBox: { background: "#0f0f0f", border: "1px solid #1a1a1a", borderRadius: "4px", padding: "20px 24px", textAlign: "left", maxWidth: "640px", margin: "0 auto" },
  scriptText: { fontSize: "13px", color: "#888", fontFamily: "'Courier New', monospace", lineHeight: 1.8, whiteSpace: "pre-wrap" },
};
// import { useState, useEffect, useRef } from "react";

// const BACKEND_URL = "http://localhost:8000";

// export default function App() {
//   const [url, setUrl] = useState("");
//   const [jobId, setJobId] = useState(null);
//   const [job, setJob] = useState(null);
//   const [error, setError] = useState("");
//   const pollRef = useRef(null);

//   // Poll status every 2 seconds while processing
//   useEffect(() => {
//     if (!jobId) return;
//     pollRef.current = setInterval(async () => {
//       try {
//         const res = await fetch(`${BACKEND_URL}/status/${jobId}`);
//         const data = await res.json();
//         setJob(data);
//         if (data.status === "done" || data.status === "error") {
//           clearInterval(pollRef.current);
//         }
//       } catch (e) {
//         clearInterval(pollRef.current);
//         setError("Lost connection to backend.");
//       }
//     }, 2000);
//     return () => clearInterval(pollRef.current);
//   }, [jobId]);

//   const handleSubmit = async () => {
//     if (!url.trim()) return;
//     setError("");
//     setJob(null);
//     setJobId(null);

//     try {
//       const res = await fetch(`${BACKEND_URL}/process`, {
//         method: "POST",
//         headers: { "Content-Type": "application/json" },
//         body: JSON.stringify({ youtube_url: url.trim() }),
//       });
//       const data = await res.json();
//       if (!res.ok) throw new Error(data.detail || "Failed to start processing");
//       setJobId(data.job_id);
//       setJob(data);
//     } catch (e) {
//       setError(e.message);
//     }
//   };

//   const handleReset = () => {
//     setUrl("");
//     setJob(null);
//     setJobId(null);
//     setError("");
//     clearInterval(pollRef.current);
//   };

//   const isProcessing = job && (job.status === "pending" || job.status === "processing");
//   const isDone = job && job.status === "done";
//   const isError = job && job.status === "error";

//   return (
//     <div style={styles.root}>
//       {/* Background grain */}
//       <div style={styles.grain} />

//       {/* Header */}
//       <header style={styles.header}>
//         <div style={styles.logo}>CLIPR</div>
//         <div style={styles.tagline}>Extract viral clips from any YouTube video — free</div>
//       </header>

//       {/* Main content */}
//       <main style={styles.main}>

//         {/* Input state */}
//         {!job && (
//           <div style={styles.inputSection}>
//             <div style={styles.inputLabel}>PASTE YOUTUBE LINK</div>
//             <div style={styles.inputRow}>
//               <input
//                 style={styles.input}
//                 type="text"
//                 placeholder="https://youtube.com/watch?v=..."
//                 value={url}
//                 onChange={(e) => setUrl(e.target.value)}
//                 onKeyDown={(e) => e.key === "Enter" && handleSubmit()}
//               />
//               <button style={styles.button} onClick={handleSubmit}>
//                 FIND CLIPS →
//               </button>
//             </div>
//             {error && <div style={styles.errorText}>{error}</div>}
//             <div style={styles.hint}>Works best with podcasts, interviews, and talk videos (5–60 min)</div>
//           </div>
//         )}

//         {/* Processing state */}
//         {isProcessing && (
//           <div style={styles.processingSection}>
//             <div style={styles.processingTitle}>ANALYZING VIDEO</div>
//             <div style={styles.progressBarOuter}>
//               <div
//                 style={{
//                   ...styles.progressBarInner,
//                   width: `${job.progress}%`,
//                 }}
//               />
//             </div>
//             <div style={styles.progressPercent}>{job.progress}%</div>
//             <div style={styles.processingMessage}>{job.message}</div>
//             <div style={styles.processingSteps}>
//               <Step done={job.progress >= 30} active={job.progress < 30 && job.progress >= 10} label="Downloading video" />
//               <Step done={job.progress >= 55} active={job.progress < 55 && job.progress >= 30} label="Transcribing audio" />
//               <Step done={job.progress >= 70} active={job.progress < 70 && job.progress >= 55} label="AI finding viral moments" />
//               <Step done={job.progress >= 100} active={job.progress < 100 && job.progress >= 70} label="Cutting & captioning clips" />
//             </div>
//           </div>
//         )}

//         {/* Error state */}
//         {isError && (
//           <div style={styles.errorSection}>
//             <div style={styles.errorTitle}>SOMETHING WENT WRONG</div>
//             <div style={styles.errorMessage}>{job.error}</div>
//             <button style={styles.button} onClick={handleReset}>TRY AGAIN</button>
//           </div>
//         )}

//         {/* Results state */}
//         {isDone && (
//           <div style={styles.resultsSection}>
//             <div style={styles.resultsHeader}>
//               <div>
//                 <div style={styles.resultsTitle}>{job.clips.length} VIRAL CLIPS FOUND</div>
//                 <div style={styles.resultsSubtitle}>Sorted by viral potential score</div>
//               </div>
//               <button style={styles.resetButton} onClick={handleReset}>
//                 ← NEW VIDEO
//               </button>
//             </div>

//             <div style={styles.clipsGrid}>
//               {job.clips.map((clip, i) => (
//                 <ClipCard key={clip.clip_number} clip={clip} index={i} />
//               ))}
//             </div>
//           </div>
//         )}
//       </main>

//       {/* Footer */}
//       <footer style={styles.footer}>
//         Free to use · No account needed · Powered by AI
//       </footer>
//     </div>
//   );
// }

// function Step({ done, active, label }) {
//   return (
//     <div style={styles.step}>
//       <div style={{
//         ...styles.stepDot,
//         background: done ? "#c8f000" : active ? "#c8f000" : "#333",
//         boxShadow: active ? "0 0 12px #c8f000" : "none",
//         opacity: done ? 1 : active ? 1 : 0.4,
//       }} />
//       <div style={{
//         ...styles.stepLabel,
//         color: done || active ? "#fff" : "#555",
//       }}>{label}</div>
//       {done && <div style={styles.stepCheck}>✓</div>}
//     </div>
//   );
// }

// function ClipCard({ clip, index }) {
//   const scoreColor = clip.viral_score >= 8 ? "#c8f000" : clip.viral_score >= 6 ? "#ffa500" : "#fff";

//   return (
//     <div style={{
//       ...styles.card,
//       animationDelay: `${index * 0.1}s`,
//     }}>
//       {/* Score badge */}
//       <div style={styles.cardTop}>
//         <div style={styles.clipNumber}>CLIP {clip.clip_number}</div>
//         <div style={{ ...styles.scoreBadge, color: scoreColor, borderColor: scoreColor }}>
//           {clip.viral_score}/10
//         </div>
//       </div>

//       {/* Title */}
//       <div style={styles.clipTitle}>{clip.title}</div>

//       {/* Hook */}
//       <div style={styles.hookLabel}>OPENING HOOK</div>
//       <div style={styles.hookText}>"{clip.hook}"</div>

//       {/* Why viral */}
//       <div style={styles.whyViralLabel}>WHY IT'LL PERFORM</div>
//       <div style={styles.whyViralText}>{clip.why_viral}</div>

//       {/* Duration + Download */}
//       <div style={styles.cardBottom}>
//         <div style={styles.duration}>{clip.duration}s</div>
//         <a
//           href={`${BACKEND_URL}${clip.download_url}`}
//           download={`clip_${clip.clip_number}.mp4`}
//           style={styles.downloadButton}
//         >
//           ↓ DOWNLOAD
//         </a>
//       </div>

//       {/* Score bar */}
//       <div style={styles.scoreBarOuter}>
//         <div style={{
//           ...styles.scoreBarInner,
//           width: `${(clip.viral_score / 10) * 100}%`,
//           background: scoreColor,
//         }} />
//       </div>
//     </div>
//   );
// }

// const styles = {
//   root: {
//     minHeight: "100vh",
//     background: "#080808",
//     color: "#fff",
//     fontFamily: "'Bebas Neue', 'Arial Narrow', sans-serif",
//     position: "relative",
//     overflow: "hidden",
//   },
//   grain: {
//     position: "fixed",
//     inset: 0,
//     backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 200 200' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)' opacity='0.04'/%3E%3C/svg%3E")`,
//     backgroundRepeat: "repeat",
//     backgroundSize: "200px",
//     pointerEvents: "none",
//     zIndex: 0,
//   },
//   header: {
//     position: "relative",
//     zIndex: 1,
//     padding: "48px 48px 0",
//     textAlign: "center",
//   },
//   logo: {
//     fontSize: "clamp(64px, 12vw, 120px)",
//     letterSpacing: "0.15em",
//     color: "#c8f000",
//     lineHeight: 1,
//     textShadow: "0 0 80px rgba(200,240,0,0.3)",
//   },
//   tagline: {
//     fontSize: "clamp(12px, 2vw, 16px)",
//     letterSpacing: "0.3em",
//     color: "#555",
//     marginTop: "8px",
//     fontFamily: "'Courier New', monospace",
//     textTransform: "uppercase",
//   },
//   main: {
//     position: "relative",
//     zIndex: 1,
//     maxWidth: "860px",
//     margin: "0 auto",
//     padding: "60px 24px",
//   },
//   inputSection: {
//     textAlign: "center",
//   },
//   inputLabel: {
//     fontSize: "13px",
//     letterSpacing: "0.4em",
//     color: "#555",
//     marginBottom: "20px",
//     fontFamily: "'Courier New', monospace",
//   },
//   inputRow: {
//     display: "flex",
//     gap: "12px",
//     maxWidth: "700px",
//     margin: "0 auto",
//     flexWrap: "wrap",
//     justifyContent: "center",
//   },
//   input: {
//     flex: 1,
//     minWidth: "280px",
//     background: "#111",
//     border: "1px solid #2a2a2a",
//     borderRadius: "4px",
//     padding: "16px 20px",
//     fontSize: "15px",
//     color: "#fff",
//     fontFamily: "'Courier New', monospace",
//     outline: "none",
//     transition: "border-color 0.2s",
//   },
//   button: {
//     background: "#c8f000",
//     color: "#000",
//     border: "none",
//     borderRadius: "4px",
//     padding: "16px 28px",
//     fontSize: "16px",
//     letterSpacing: "0.15em",
//     cursor: "pointer",
//     fontFamily: "'Bebas Neue', sans-serif",
//     transition: "all 0.2s",
//     whiteSpace: "nowrap",
//   },
//   hint: {
//     marginTop: "20px",
//     fontSize: "12px",
//     color: "#444",
//     letterSpacing: "0.2em",
//     fontFamily: "'Courier New', monospace",
//   },
//   errorText: {
//     color: "#ff4444",
//     fontSize: "13px",
//     marginTop: "16px",
//     fontFamily: "'Courier New', monospace",
//   },
//   processingSection: {
//     textAlign: "center",
//     maxWidth: "560px",
//     margin: "0 auto",
//   },
//   processingTitle: {
//     fontSize: "clamp(32px, 6vw, 56px)",
//     letterSpacing: "0.2em",
//     color: "#c8f000",
//     marginBottom: "40px",
//   },
//   progressBarOuter: {
//     height: "3px",
//     background: "#1a1a1a",
//     borderRadius: "2px",
//     overflow: "hidden",
//     marginBottom: "12px",
//   },
//   progressBarInner: {
//     height: "100%",
//     background: "#c8f000",
//     borderRadius: "2px",
//     transition: "width 0.8s ease",
//     boxShadow: "0 0 12px rgba(200,240,0,0.6)",
//   },
//   progressPercent: {
//     fontSize: "48px",
//     color: "#c8f000",
//     marginBottom: "8px",
//   },
//   processingMessage: {
//     fontSize: "13px",
//     color: "#555",
//     fontFamily: "'Courier New', monospace",
//     marginBottom: "48px",
//     letterSpacing: "0.1em",
//   },
//   processingSteps: {
//     display: "flex",
//     flexDirection: "column",
//     gap: "16px",
//     textAlign: "left",
//     maxWidth: "320px",
//     margin: "0 auto",
//   },
//   step: {
//     display: "flex",
//     alignItems: "center",
//     gap: "12px",
//   },
//   stepDot: {
//     width: "8px",
//     height: "8px",
//     borderRadius: "50%",
//     flexShrink: 0,
//     transition: "all 0.3s",
//   },
//   stepLabel: {
//     fontSize: "13px",
//     letterSpacing: "0.2em",
//     fontFamily: "'Courier New', monospace",
//     transition: "color 0.3s",
//     flex: 1,
//   },
//   stepCheck: {
//     color: "#c8f000",
//     fontSize: "14px",
//   },
//   errorSection: {
//     textAlign: "center",
//   },
//   errorTitle: {
//     fontSize: "clamp(32px, 6vw, 56px)",
//     color: "#ff4444",
//     marginBottom: "16px",
//     letterSpacing: "0.2em",
//   },
//   errorMessage: {
//     color: "#666",
//     fontFamily: "'Courier New', monospace",
//     fontSize: "13px",
//     marginBottom: "32px",
//     maxWidth: "500px",
//     margin: "0 auto 32px",
//     lineHeight: 1.6,
//   },
//   resultsSection: {},
//   resultsHeader: {
//     display: "flex",
//     justifyContent: "space-between",
//     alignItems: "flex-end",
//     marginBottom: "40px",
//     flexWrap: "wrap",
//     gap: "16px",
//   },
//   resultsTitle: {
//     fontSize: "clamp(28px, 5vw, 48px)",
//     color: "#c8f000",
//     letterSpacing: "0.1em",
//   },
//   resultsSubtitle: {
//     fontSize: "12px",
//     color: "#444",
//     letterSpacing: "0.3em",
//     fontFamily: "'Courier New', monospace",
//     marginTop: "4px",
//   },
//   resetButton: {
//     background: "transparent",
//     border: "1px solid #2a2a2a",
//     color: "#555",
//     padding: "10px 20px",
//     fontSize: "14px",
//     letterSpacing: "0.15em",
//     cursor: "pointer",
//     fontFamily: "'Bebas Neue', sans-serif",
//     borderRadius: "4px",
//     transition: "all 0.2s",
//   },
//   clipsGrid: {
//     display: "flex",
//     flexDirection: "column",
//     gap: "2px",
//   },
//   card: {
//     background: "#0f0f0f",
//     border: "1px solid #1a1a1a",
//     borderRadius: "4px",
//     padding: "28px 32px",
//     position: "relative",
//     transition: "border-color 0.2s",
//   },
//   cardTop: {
//     display: "flex",
//     justifyContent: "space-between",
//     alignItems: "center",
//     marginBottom: "12px",
//   },
//   clipNumber: {
//     fontSize: "11px",
//     letterSpacing: "0.4em",
//     color: "#444",
//     fontFamily: "'Courier New', monospace",
//   },
//   scoreBadge: {
//     fontSize: "14px",
//     letterSpacing: "0.2em",
//     border: "1px solid",
//     padding: "4px 10px",
//     borderRadius: "2px",
//     fontFamily: "'Courier New', monospace",
//   },
//   clipTitle: {
//     fontSize: "clamp(18px, 3vw, 26px)",
//     letterSpacing: "0.05em",
//     marginBottom: "20px",
//     lineHeight: 1.2,
//   },
//   hookLabel: {
//     fontSize: "10px",
//     letterSpacing: "0.4em",
//     color: "#444",
//     fontFamily: "'Courier New', monospace",
//     marginBottom: "6px",
//   },
//   hookText: {
//     fontSize: "14px",
//     color: "#aaa",
//     fontFamily: "'Courier New', monospace",
//     fontStyle: "italic",
//     marginBottom: "20px",
//     lineHeight: 1.5,
//     borderLeft: "2px solid #222",
//     paddingLeft: "12px",
//   },
//   whyViralLabel: {
//     fontSize: "10px",
//     letterSpacing: "0.4em",
//     color: "#444",
//     fontFamily: "'Courier New', monospace",
//     marginBottom: "6px",
//   },
//   whyViralText: {
//     fontSize: "13px",
//     color: "#666",
//     fontFamily: "'Courier New', monospace",
//     marginBottom: "24px",
//     lineHeight: 1.6,
//   },
//   cardBottom: {
//     display: "flex",
//     justifyContent: "space-between",
//     alignItems: "center",
//     marginBottom: "16px",
//   },
//   duration: {
//     fontSize: "12px",
//     color: "#444",
//     letterSpacing: "0.3em",
//     fontFamily: "'Courier New', monospace",
//   },
//   downloadButton: {
//     background: "#c8f000",
//     color: "#000",
//     padding: "10px 20px",
//     fontSize: "14px",
//     letterSpacing: "0.2em",
//     textDecoration: "none",
//     borderRadius: "3px",
//     fontFamily: "'Bebas Neue', sans-serif",
//     transition: "opacity 0.2s",
//     display: "inline-block",
//   },
//   scoreBarOuter: {
//     height: "2px",
//     background: "#1a1a1a",
//     borderRadius: "1px",
//     overflow: "hidden",
//   },
//   scoreBarInner: {
//     height: "100%",
//     borderRadius: "1px",
//     transition: "width 1s ease",
//   },
//   footer: {
//     position: "relative",
//     zIndex: 1,
//     textAlign: "center",
//     padding: "32px",
//     fontSize: "11px",
//     letterSpacing: "0.3em",
//     color: "#333",
//     fontFamily: "'Courier New', monospace",
//   },
// };