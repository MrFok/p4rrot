// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLanguagePreference } from "@/i18n";
import { p4ComparisonDiff } from "@/lib/p4-comparison";
import type { FileDiff } from "@/types/diff";
import { P4CompareRevisions } from "./p4-compare-revisions";

const calls = vi.hoisted(() => ({
  connection: { client: "client" }, compareFiles: vi.fn(), invoke: vi.fn(), error: vi.fn(),
  prefs: { p4DiffTool: "p4merge", diffIgnoreWhitespace: false },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: calls.invoke }));
vi.mock("@/lib/git", () => ({ gitApi: {} }));
vi.mock("sonner", () => ({ toast: { error: calls.error } }));
vi.mock("@/state/workspace-context", () => ({ useWorkspaceSelect: (pick: (state: typeof calls) => unknown) => pick(calls) }));
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => calls }));
vi.mock("./p4-diff", () => ({ P4Diff: ({ diff, loading }: { diff: FileDiff | null; loading: boolean }) =>
  <div data-loading={loading}>{diff?.lines.map(line => line.content)}</div> }));

const path = "//depot/app.ts";
const left = { depotPath: path, rev: "2", change: "42", user: "a", action: "edit", time: 1, description: "" };
const base = { kind: "revision", depotPath: path, revision: "2" };
const head = { kind: "workspace" };
const preview = (fingerprint: string) => p4ComparisonDiff({ kind: "text", path, before: "old", after: "new", fingerprint });
let root: Root;
async function render() {
  await act(async () => root.render(<P4CompareRevisions path={path} revisions={[left]} initial={{ left, right: null }}
    loading={false} error={null} close={vi.fn()} />));
}
function launch() {
  return [...document.querySelectorAll("button")].find(button => button.textContent?.includes("P4Merge"))!;
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.resetAllMocks();
  calls.prefs.diffIgnoreWhitespace = false;
  calls.compareFiles.mockResolvedValue(preview("forward"));
  calls.invoke.mockResolvedValue(undefined);
  root = createRoot(document.createElement("div"));
});
afterEach(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });

it("launches with the current ordered preview and explains stale bytes", async () => {
  await render();
  const check = (request: object, fingerprint: string) => expect(calls.invoke).toHaveBeenLastCalledWith("open_diff_document", {
    source: { kind: "perforce", connection: calls.connection, source: { kind: "compare", request } },
    externalDiff: true, line: null, fingerprint,
  });
  await act(async () => launch().click());
  check({ path, base, head }, "forward");
  calls.compareFiles.mockResolvedValue(preview("reverse"));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Swap sides"]')!.click());
  calls.invoke.mockRejectedValueOnce({ code: "staleReview" });
  await act(async () => launch().click());
  check({ path, base: head, head: base }, "reverse");
  expect(calls.error).toHaveBeenCalledWith(expect.stringContaining("Refresh the comparison"));
  calls.compareFiles.mockResolvedValue(preview("refreshed"));
  await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Refresh"]')!.click());
  await act(async () => launch().click());
  check({ path, base: head, head: base }, "refreshed");
});

it("clears the preview and blocks launch while the whitespace setting reloads", async () => {
  await render();
  expect(document.querySelector('[data-loading="false"]')?.textContent).toContain("old");
  calls.compareFiles.mockReturnValue(new Promise(() => {}));
  calls.prefs.diffIgnoreWhitespace = true;
  await render();
  expect(document.querySelector('[data-loading="true"]')?.textContent).toBe("");
  expect(launch().disabled).toBe(true);
  expect(calls.compareFiles).toHaveBeenCalledTimes(2);
});

it("still launches without a fingerprint when the preview exceeds the text limit", async () => {
  calls.compareFiles.mockRejectedValue(new Error("Text limit"));
  await render();
  await act(async () => launch().click());
  expect(calls.invoke).toHaveBeenCalledWith("open_diff_document", expect.objectContaining({ externalDiff: true }));
  expect(calls.invoke.mock.calls[0][1].fingerprint).toBeUndefined();
});
