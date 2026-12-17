import { afterAll, beforeAll, expect, it } from "vitest";
import { setLanguagePreference } from "@/i18n";
import type { P4Preview } from "@/types/p4";
import { diffLabels } from "./p4-diff-labels";

const path = "//depot/art/notes.txt";
const preview: P4Preview = { path, oldPath: null, binary: false, truncated: false, lines: [] };
const shelf = { kind: "shelf", path, changeId: "83" } as const;
const opened = { kind: "opened", path } as const;
const revision = { kind: "revision", path, revision: "8" } as const;

beforeAll(() => setLanguagePreference("en"));
afterAll(() => setLanguagePreference("system"));

it.each(["delete", "move/delete"])("marks the submitted %s without losing the target revision", action => {
  expect(diffLabels(revision, preview, "91", action)).toEqual(["#7", "#8 · CL 91 · Deleted"]);
});

it.each(["add", "move/add"])("distinguishes a submitted %s after deletion from the first revision", action => {
  expect(diffLabels(revision, preview, "91", action)).toEqual(["#7 · No prior file", "#8 · CL 91"]);
  expect(diffLabels({ ...revision, revision: "1" }, preview, "91", action)).toEqual(["No prior file", "#1 · CL 91"]);
});

it("uses available preview metadata and does not infer deletion from empty content", () => {
  expect(diffLabels(revision, { ...preview, action: "delete" })).toEqual(["#7", "#8 · Deleted"]);
  expect(diffLabels(revision, preview)).toEqual(["#7", "#8"]);
});

it.each(["add", "move/add"])("shows no prior file for a shelved %s even with a recorded revision", action => {
  expect(diffLabels(shelf, { ...preview, baseRevision: 7, action }, "91"))
    .toEqual(["No prior file", "Shelf CL 83"]);
});

it.each(["delete", "move/delete"])("keeps the exact base and marks only the target deleted for %s", action => {
  const diff = { ...preview, baseRevision: 7, action };
  expect(diffLabels(shelf, diff, "91")).toEqual(["Shelf base #7", "Shelf CL 83 · Deleted"]);
  expect(diffLabels(opened, diff, "default")).toEqual(["Synced #7", "Workspace file · Deleted"]);
});

it("keeps unknown bases distinct from an absent file", () => {
  const diff = { ...preview, baseRevision: null, action: "edit" };
  expect(diffLabels(shelf, diff)).toEqual(["Shelf base", "Shelf CL 83"]);
  expect(diffLabels(opened, diff, "default")).toEqual(["Synced revision", "Workspace file"]);
});
