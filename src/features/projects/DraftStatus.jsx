export function DraftStatus({ workspace, quiet = false }) {
  const { client, loading, saving, dirty, error, conflict, recovered } = workspace;
  if (quiet && !saving && !error && !conflict && !dirty && !recovered) return null; // Next to finished clips, "All changes saved" is only in the way.
  return <div className="project-save-status">
    <span role="status">{loading ? "Loading draft…" : conflict ? "Review newer edits" : saving ? "Saving changes…" : error ? "Changes need attention" : dirty ? "Unsaved changes" : "All changes saved"}</span>
    {recovered && !conflict && <span className="project-muted">Recovered input from this tab</span>}
    {error && <div className="project-notice" role="alert"><p>{error}</p><button className="project-button" disabled={loading || saving}
      onClick={() => workspace.workspace ? client.flush() : client.load()}>{workspace.workspace ? "Retry saving draft" : "Retry loading project"}</button></div>}
    {conflict && <div className="project-notice conflict" role="alert">
      <p>This project has newer edits. Your draft is still here.</p>
      <details><summary>Compare the saved draft</summary><div className="project-remote-draft"><strong>{conflict.remote.name}</strong>
        {Object.entries(conflict.remote.draft).filter(([key]) => key !== "kind").map(([key, value]) => <div key={key}>
          <span>{{ url: "Video link", script: "Script", topic: "Topic", template: "Template", voice: "Voice", background_asset_id: "Background video" }[key]}</span>
          <pre>{key === "background_asset_id" ? value ? "Saved video selected" : "No background selected" : value}</pre></div>)}
      </div></details>
      <p className="project-muted">Keep your changed fields and the other saved fields, or use the saved draft.</p>
      <div className="project-actions"><button className="project-button" onClick={() => client.resolveConflict("local")}>Keep my changes</button>
        <button className="project-button subtle" onClick={() => client.resolveConflict("remote")}>Use saved draft</button></div>
    </div>}
  </div>;
}
