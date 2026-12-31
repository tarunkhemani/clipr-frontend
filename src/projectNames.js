/** The title of the video stands in until somebody types a name. The saved name itself does not change. */
export const shownProjectName = (name, summary) => summary && name === summary.name ? summary.title : name;

const states = { queued: "In line", running: "Working…", failed: "Failed", cancelled: "Cancelled", completed: "Done", partial: "Partly done" };
const count = clips => clips === 1 ? "1 clip" : `${clips} clips`;

/** One line about a project in the list: what it is and how far its newest job got. */
export function projectState(project) {
  if (!project.job_state) return "Draft";
  if (project.kind !== "clips") return states[project.job_state];
  if (project.job_state === "completed") return project.clips ? count(project.clips) : "No clips";
  if (project.job_state === "partial") return project.clips ? count(project.clips) + ", not complete" : states.partial;
  return states[project.job_state];
}
export const isBusy = project => ["queued", "running"].includes(project.job_state);
