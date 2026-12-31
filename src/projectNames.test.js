import test from "node:test";
import assert from "node:assert/strict";
import { createProjectClient } from "./projectClient.js";
import { projectState, shownProjectName } from "./projectNames.js";

const project = { schema_version: 1, id: "a".repeat(32), name: "Untitled clips", kind: "clips", content_profile: "general", language: "en", current_revision: 4,
  created_at: "2026-12-31T00:00:00Z", updated_at: "2026-12-31T00:00:00Z", archived: false, title: "A video", video_url: null, job_state: "completed", clips: 5 };

test("the video's title stands in until somebody types a name", () => {
  assert.equal(shownProjectName("Untitled clips", null), "Untitled clips");
  assert.equal(shownProjectName("Untitled clips", project), "A video");
  assert.equal(shownProjectName("A video, part 1", project), "A video, part 1");
  assert.equal(shownProjectName("", project), "");
});

test("the list says how far a project is", () => {
  const say = changes => projectState({ ...project, ...changes });
  assert.deepEqual([say({}), say({ clips: 1 }), say({ clips: 0 }), say({ job_state: "partial", clips: 2 }), say({ job_state: "running" }), say({ job_state: null })],
    ["5 clips", "1 clip", "No clips", "2 clips, not complete", "Working…", "Draft"]);
  assert.equal(say({ kind: "story", clips: 0 }), "Done");
});

test("the list asks for current or archived projects and checks the answer", async () => {
  const asked = [], client = createProjectClient({ base: "/api/v1", storage: null, clientId: "test",
    fetchImpl: async url => { asked.push(url); return new Response(JSON.stringify([project])); } });
  assert.deepEqual(await client.summaries(undefined, { offset: 40 }), [project]);
  await client.summaries(undefined, { archived: true });
  assert.deepEqual(asked, ["/api/v1/project-summaries?limit=40&offset=40", "/api/v1/project-summaries?limit=40&offset=0&archived=true"]);
});
