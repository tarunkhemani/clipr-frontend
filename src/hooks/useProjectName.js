import { useEffect, useState } from "react";
import { createProjectClient } from "../projectClient.js";
import { shownProjectName } from "../projectNames.js";

/** The name to show for an open project, and whether it is archived. The title of the video arrives with its import. */
export function useProjectName(projectId, workspace, job) {
  const [summary, setSummary] = useState(null), [restoreError, setRestoreError] = useState("");
  const project = workspace.workspace?.project;
  useEffect(() => {
    const controller = new AbortController();
    // Without an answer the page simply keeps the saved name.
    createProjectClient().summary(projectId, controller.signal).then(setSummary, () => {});
    return () => controller.abort();
  }, [projectId, job?.job_id, job?.stage, project?.name]);
  async function restore() {
    setRestoreError("");
    try {
      await createProjectClient().update(projectId, { schema_version: 1, expected_revision: project.current_revision, archived: false });
    } catch (error) { setRestoreError(error.message); }
    await workspace.client.load();
  }
  return { shownName: shownProjectName(workspace.name, summary), archived: project?.archived === true, restore, restoreError };
}
