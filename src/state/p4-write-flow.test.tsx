// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { P4DialogHost } from "@/components/p4/p4-dialog-host";
import { setLanguagePreference } from "@/i18n";
import { p4Api } from "@/lib/p4";
import { defaultPrefs } from "@/lib/prefs";
import type { P4Changelist } from "@/types/p4";
import { P4Provider, useP4 } from "./p4-context";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@/components/p4/p4-connection-dialog", () => ({ P4ConnectionDialog: () => null }));
vi.mock("@/components/p4/p4-login-dialog", () => ({
  P4LoginDialog: ({ finish }: { finish: (ok: boolean) => void }) => <button onClick={() => finish(true)}>Sign in</button>,
}));
const tab = { id: "p4:/work", kind: "repo", vcs: "perforce", path: "/work", name: "example" };
const model = {
  activeTab: tab, tabs: [tab], beginActivity: vi.fn(() => "activity"), endActivity: vi.fn(),
  runActivity: vi.fn(async (_label: string, _detail: string, run: (id: string) => Promise<unknown>) => run("activity")),
  setTabMeta: vi.fn(), retargetRepoTab: vi.fn(), refreshRecents: vi.fn(),
  prefs: { ...defaultPrefs, p4RefreshMinutes: 0 },
};
vi.mock("@/state/activity-context", () => ({ useActivityActions: () => model }));
vi.mock("@/state/workspace-context", () => ({ useWorkspacePick: () => model }));
const connection = { root: "/work", client: "example", port: "server:1666", user: "alice", charset: "", stream: null, server: "" };
const files = ["10", "20", "30", "default"].map(change => ({ change, path: `//depot/${change}.txt` }));
const selection = {
  selectedPaths: [files[0].path], expectedPaths: [files[0].path, files[1].path],
  expectedActions: ["edit", "edit"], moveUncheckedToDefault: true,
};
function pending(id: string, depotPath: string, shelved = false): P4Changelist {
  return {
    id, user: "alice", client: "example", status: "pending", description: "", time: 0, shelved,
    files: [{ depotPath, localPath: "", action: "edit", rev: "1", shelved, binary: false, status: "", detail: "" }],
  };
}
let state: ReturnType<typeof useP4>, root: Root, host: HTMLDivElement;
function Capture() {
  const value = useP4();
  useLayoutEffect(() => { state = value; });
  return <P4DialogHost />;
}
function row(path: string) {
  return [...document.querySelectorAll('[role="listitem"]')].find(item => item.textContent?.includes(path))?.textContent;
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  setLanguagePreference("en");
  vi.spyOn(p4Api, "open").mockResolvedValue({ status: "ready", connection, pending: [] });
  vi.spyOn(p4Api, "refreshPending").mockResolvedValue([]);
  vi.spyOn(p4Api, "openedDiff").mockResolvedValue({ path: "", oldPath: null, binary: false, truncated: false, lines: [] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<P4Provider><Capture /></P4Provider>));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("shows unchecked files now open in Default after a rejected numbered submit", async () => {
  const submit = vi.spyOn(p4Api, "submit").mockRejectedValue(new Error("Submit rejected"));
  vi.mocked(p4Api.refreshPending).mockResolvedValueOnce([
    pending("10", files[0].path), pending("default", files[1].path), pending("20", files[1].path, true),
  ]);
  await act(async () => { expect(await state.submitChange("10", "Review", undefined, selection)).toBe(false); });
  expect(state.pending[1].id).toBe("default");
  expect(document.body.textContent).toContain("Submit rejected");
  expect(row(files[1].path)).toContain("Skipped");
  expect(row(files[1].path)).toContain("Open in Default");
  expect(row(files[0].path)).toContain("Open in change 10");
  expect(submit).toHaveBeenCalledOnce();
  expect(state.busy).toBe(false);
});

it("keeps the original error and never reports cached or preview locations after a failed refresh", async () => {
  vi.spyOn(p4Api, "submit").mockRejectedValue(new Error("Connection reset"));
  vi.mocked(p4Api.refreshPending).mockImplementationOnce(async (_connection, preview) => {
    preview?.([pending("default", files[1].path)]);
    throw new Error("Refresh unavailable");
  });
  await act(async () => { await state.submitChange("10", "Review", undefined, selection); });
  expect(document.body.textContent).toContain("Connection reset");
  expect(document.body.textContent).toContain("Refresh unavailable");
  expect(row(files[0].path)).toContain("Unknown");
  expect(row(files[1].path)).not.toContain("Open in Default");
});

it("stops at the rejected shelf and distinguishes completed, stale and unattempted changes", async () => {
  const shelve = vi.spyOn(p4Api, "shelve").mockResolvedValueOnce(undefined)
    .mockRejectedValueOnce({ code: "staleReview", message: "Stale" });
  await act(async () => { expect(await state.shelveFiles(files)).toBe(false); });
  expect(shelve.mock.calls.map(call => call[1])).toEqual(["10", "20"]);
  expect(row(files[0].path)).toContain("Completed");
  expect(row(files[1].path)).toContain("Failed");
  expect(row(files[2].path)).toContain("Skipped");
  expect(row(files[3].path)).toContain("Skipped");
  expect(p4Api.refreshPending).toHaveBeenCalledOnce();
});

it("retries only the read after login when a lock group loses its ticket", async () => {
  const expired = { code: "p4LoginRequired", message: "Ticket expired" };
  const lock = vi.spyOn(p4Api, "fileAction").mockResolvedValueOnce(undefined).mockRejectedValueOnce(expired);
  vi.mocked(p4Api.refreshPending).mockRejectedValueOnce(expired);
  let operation!: Promise<void>;
  await act(async () => { operation = state.lockFiles(files, true); });
  await act(async () => { document.querySelector("button")!.click(); });
  expect(lock.mock.calls.map(call => call[3])).toEqual(["10", "20"]);
  await act(async () => operation);
  expect(p4Api.refreshPending).toHaveBeenCalledTimes(2);
  expect(row(files[0].path)).toContain("Completed");
  expect(row(files[1].path)).toContain("Unknown");
  expect(row(files[2].path)).toContain("Skipped");
  expect(state.busy).toBe(false);
});

it("refreshes a rejected batch without guessing which files were edited", async () => {
  const edit = vi.spyOn(p4Api, "fileAction").mockRejectedValue(new Error("Interrupted"));
  await act(async () => state.fileAction("edit", selection.expectedPaths));
  expect(p4Api.refreshPending).toHaveBeenCalledOnce();
  expect(edit).toHaveBeenCalledOnce();
  for (const path of selection.expectedPaths) expect(row(path)).toContain("Unknown");
});

it("records a completed reopen separately from an interrupted shelf and never repeats the move", async () => {
  const reopen = vi.spyOn(p4Api, "reopen").mockResolvedValue(undefined);
  const shelve = vi.spyOn(p4Api, "shelve").mockRejectedValue({ code: "p4LoginRequired", message: "Ticket expired" });
  await act(async () => state.placeFiles([{ ...files[0], shelved: false }], "20", true));
  expect(reopen).toHaveBeenCalledExactlyOnceWith(connection, "20", [files[0].path]);
  expect(shelve).toHaveBeenCalledExactlyOnceWith(connection, "20", [files[0].path]);
  const rows = [...document.querySelectorAll('[role="listitem"]')].map(item => item.textContent);
  expect(rows[0]).toContain("Completed");
  expect(rows[0]).toContain("Move to Change 20");
  expect(rows[1]).toContain("Unknown");
  expect(rows[1]).toContain("Shelve");
  expect(p4Api.refreshPending).toHaveBeenCalledOnce();
});

it("shows interrupted sync batches without assigning aggregate warnings to specific targets", async () => {
  const sync = vi.spyOn(p4Api, "sync").mockResolvedValue({
    output: {
      failed: true, updated: 1, added: 0, deleted: 0, unchanged: false, warnings: { writable: 1 },
      diagnostics: 1, firstDiagnostic: "TCP receive failed.", interruptedBatch: [1, 2],
    }, autoResolve: null,
  });
  await act(async () => state.sync(files.map(file => file.path)));
  expect(document.body.textContent).toContain("Updated 1 file.");
  expect(document.body.textContent).toContain("TCP receive failed.");
  expect(row(files[0].path)).toContain("Unknown");
  expect(row(files[1].path)).toContain("Unknown");
  expect(row(files[2].path)).toContain("Skipped");
  expect(sync).toHaveBeenCalledOnce();
  expect(p4Api.refreshPending).toHaveBeenCalledOnce();
});

it("releases a cancelled multi-target transfer before the refresh completes", async () => {
  const sync = vi.spyOn(p4Api, "sync").mockRejectedValue("Cancelled");
  let finish!: (changes: P4Changelist[]) => void;
  vi.mocked(p4Api.refreshPending).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await act(async () => state.sync(selection.expectedPaths));
  expect(state.busy).toBe(false);
  for (const path of selection.expectedPaths) expect(row(path)).toContain("Unknown");
  await act(async () => finish([]));
  expect(sync).toHaveBeenCalledOnce();
});
