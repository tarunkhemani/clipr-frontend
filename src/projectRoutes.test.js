import test from "node:test";
import assert from "node:assert/strict";
import { newProjectHref, parseProjectRoute, projectHref } from "./projectRoutes.js";

const id = "a".repeat(32), jobId = "b".repeat(32);
test("stable routes reopen projects, saved jobs and drafts through direct URLs", () => {
  assert.deepEqual(parseProjectRoute("/"), { page: "home" });
  assert.deepEqual(parseProjectRoute(projectHref(id)), { page: "project", projectId: id, jobId: null, draftView: false });
  assert.equal(parseProjectRoute(projectHref(id, { jobId })).jobId, jobId);
  assert.equal(parseProjectRoute(projectHref(id, { draftView: true })).draftView, true);
  assert.deepEqual(parseProjectRoute(newProjectHref("clips", id)), { page: "new", kind: "clips", key: id });
});
test("malformed route identities never become filesystem or API fragments", () => {
  for (const path of ["/projects/../../secret", "/projects/not-an-id", `/projects/${id}?job=../source`, "/new/unknown", "/new/story?key=../../source"]) {
    assert.equal(parseProjectRoute(path).page, "missing");
  }
  assert.throws(() => projectHref("../source"), /Invalid/);
  assert.throws(() => newProjectHref("unknown"), /Invalid/);
});

test("framing links retain the ranked output, cut and exact comparison instant", () => {
  const framingAssetId = "c".repeat(32), cutId = "d".repeat(32);
  const path = projectHref(id, { jobId, framingAssetId, cutId, timeUs: 1700000 });
  assert.deepEqual(parseProjectRoute(path), { page: "project", projectId: id, jobId, draftView: false, framingAssetId, cutId, timeUs: 1700000 });
  for (const query of [`frame=${framingAssetId}&cut=${cutId}`, `job=${jobId}&frame=../original&cut=${cutId}`,
    `job=${jobId}&frame=${framingAssetId}&cut=${cutId}&time=-1`, `job=${jobId}&frame=${framingAssetId}&cut=${cutId}&time=1.2`,
    `job=${jobId}&frame=${framingAssetId}&cut=${cutId}&time=9007199254740992`]) assert.equal(parseProjectRoute(`/projects/${id}?${query}`).page, "missing");
});

test("clip review links reopen an output or the manual source for one job", () => {
  for (const clipReview of ["c".repeat(32), "source"]) {
    assert.deepEqual(parseProjectRoute(projectHref(id, { jobId, clipReview })),
      { page: "project", projectId: id, jobId, draftView: false, clipReview });
  }
  assert.equal(parseProjectRoute(`/projects/${id}?review=source`).page, "missing");
  assert.equal(parseProjectRoute(`/projects/${id}?job=${jobId}&review=../original`).page, "missing");
  assert.throws(() => projectHref(id, { jobId, clipReview: "source", draftView: true }), /Invalid/);
});
