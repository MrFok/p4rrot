// @vitest-environment jsdom
import { act, useContext, useLayoutEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { p4Api } from "@/lib/p4";
import { beginOfflineEdit } from "@/lib/p4-workspace-scan";
import { loadOfflineHistory, saveOfflineHistory } from "@/lib/p4-offline-history";
import { defaultPrefs } from "@/lib/prefs";
import type { P4Changelist } from "@/types/p4";
import { P4Provider, useP4 } from "./p4-context";
import { P4DialogContext, type P4Dialogs } from "./p4-dialogs";

vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@/components/p4/p4-connection-dialog", () => ({ P4ConnectionDialog: () => null }));
const tab = { id: "p4:/work", kind: "repo", vcs: "perforce", path: "/work", name: "example" };
const model = {
  activeTab: tab, tabs: [tab], beginActivity: vi.fn(() => "activity"), endActivity: vi.fn(),
  setTabMeta: vi.fn(), retargetRepoTab: vi.fn(), refreshRecents: vi.fn(),
  prefs: { ...defaultPrefs, p4RefreshMinutes: 0 },
};
vi.mock("@/state/activity-context", () => ({useActivityActions: () => model}));
vi.mock("@/state/workspace-context", () => ({useWorkspacePick: () => model}));
const connection = {root: "/work", client: "example", port: "server:1666", user: "alice", charset: "", stream: null, server: ""};
let state: ReturnType<typeof useP4>, dialogs: P4Dialogs, root: Root;
function Capture() {
  const value = useP4();
  const current = useContext(P4DialogContext)!;
  useLayoutEffect(() => { state = value; dialogs = current; });
  return null;
}

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  model.activeTab = tab;
  model.tabs = [tab];
  vi.spyOn(p4Api, "open").mockResolvedValue({ status: "ready", connection, pending: [] });
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function render() {
  await act(async () => root.render(<P4Provider><Capture /></P4Provider>));
}

it("keeps the session during a transport failure and clears the indicator on recovery", async () => {
  await render();
  const read = vi.spyOn(p4Api, "refreshPending").mockRejectedValueOnce(new Error("Perforce client error:\nConnect to server failed; check P4PORT."))
    .mockResolvedValueOnce([]);
  await act(async () => state.refresh(true));
  expect(state.disconnected).toBe(true);
  expect(state.connection).toEqual(connection);
  expect(state.offline).toBe(false);
  await act(async () => state.refresh());
  expect(state.disconnected).toBe(false);
  read.mockRejectedValueOnce({ code: "p4LoginRequired", message: "Perforce login is required." });
  await act(async () => state.refresh(true));
  expect(state.disconnected).toBe(false);
});

it("does not fetch a diff when a quiet pending read completes offline", async () => {
  await render();
  let finish!: (rows: P4Changelist[]) => void;
  vi.spyOn(p4Api, "refreshPending").mockReturnValue(new Promise(resolve => {finish = resolve;}));
  const diff = vi.spyOn(p4Api, "openedDiff").mockRejectedValue(new Error("Offline"));
  let refresh!: Promise<void>;
  await act(async () => { refresh = state.refresh(true); });
  await act(async () => state.workOffline());
  expect(state.offline).toBe(true);
  await act(async () => {
    finish([{
      id: "default", user: "alice", client: "example", status: "pending", description: "",
      time: 0, shelved: false, stream: null, shelvedStream: null,
      files: [{depotPath: "//depot/a", localPath: "/work/a", action: "edit", rev: "1",
        shelved: false, binary: false, status: "", detail: ""}],
    }]);
    await refresh;
  });
  expect(diff).not.toHaveBeenCalled();
});

it.each(["login", "open"])("returns to offline after cancelling %s and allows retry", async step => {
  await render();
  await act(async () => state.workOffline());
  if (step === "login") vi.mocked(p4Api.open).mockResolvedValueOnce({status: "login", connection});
  else vi.mocked(p4Api.open).mockRejectedValueOnce("Cancelled");
  await act(async () => state.reconnectAndReview());
  if (step === "login") await act(async () => dialogs.login!.finish(false));
  expect(state.offline).toBe(true);
  expect(dialogs.scan).toBeNull();
  await act(async () => state.reconnectAndReview());
  expect(state.offline).toBe(false);
  expect(dialogs.scan?.operation).toBe("reconcile");
});

it("recognizes legacy Windows offline flags and expires every alias on reconnect", async () => {
  vi.stubGlobal("navigator", {userAgent: "Windows"});
  model.activeTab = {...tab, path: "c:\\sample", id: "p4:c:\\sample"};
  model.tabs = [model.activeTab];
  localStorage.setItem("p4rrot.offline.p4:C:\\Sample", "1");
  localStorage.setItem("p4rrot.history.v1.C:\\Sample", "{}");
  vi.mocked(p4Api.open).mockResolvedValue({status: "ready", connection: {...connection, root: model.activeTab.path}, pending: []});
  await render();
  expect(state.offline).toBe(true);
  expect(p4Api.open).not.toHaveBeenCalled();
  await act(async () => state.reconnectAndReview());
  expect(state.offline).toBe(false);
  expect(Object.keys(localStorage).filter(key => /^p4rrot\.(offline|history)\./.test(key))).toEqual([]);
});

it("keeps viewed paths when empty submitted rows reload and history is saved", async () => {
  const changes = ["42", "41"].map((id): P4Changelist => ({
    id, user: "alice", client: "example", status: "submitted", description: "update",
    time: 0, shelved: false, stream: null, shelvedStream: null, files: [],
  }));
  vi.spyOn(p4Api, "submitted").mockResolvedValue({ changes, hasMore: false, scannedThrough: null });
  const describe = vi.spyOn(p4Api, "describe").mockImplementation(async (_, id) => ({
    change: { ...changes.find(row => row.id === id)!, files: [{ depotPath: "//depot/" + id, localPath: "",
      action: "edit", rev: "1", shelved: false, binary: false, status: "", detail: "" }] }, diffs: [],
  }));
  await render();
  await act(async () => state.loadSubmitted());
  await act(async () => state.selectSubmitted("42"));
  await act(async () => state.selectSubmitted("41"));
  await act(async () => state.loadSubmitted());
  await act(async () => state.workOffline());
  expect(state.offlineContext?.users.get("42")).toBe("alice");
  const snapshot = state.cachedChanges!;
  expect(snapshot.submitted.flatMap(row => row.files)).toEqual([{ depotPath: "//depot/42" }, { depotPath: "//depot/41" }]);
  saveOfflineHistory(tab.path, snapshot);
  expect(loadOfflineHistory(tab.path)).toEqual(snapshot);
  expect(describe).toHaveBeenCalledTimes(2);
});

it("keeps the current local view when going offline without exposing a live connection", async () => {
  await render();
  await act(async () => state.setView("workspace"));
  await act(async () => state.workOffline());
  expect(state.view).toBe("workspace");
  expect(state.connection).toBeNull();
  expect(state.offlineContext?.client).toBe(connection.client);
});

it("holds reconnect until the offline checkout and reminder write have finished", async () => {
  await render();
  await act(async () => state.workOffline());
  let release!: () => void;
  await act(async () => { release = beginOfflineEdit(tab.path)!; });
  try {
    expect(state.busy).toBe(true);
    await act(async () => state.reconnectAndReview());
    expect(state.offline).toBe(true);
  } finally {
    await act(async () => release());
  }
  expect(state.busy).toBe(false);
  await act(async () => state.reconnectAndReview());
  expect(state.offline).toBe(false);
});
