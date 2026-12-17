// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
  addScanFolders, abortableScan, assignOfflineReminders, forgetOfflineFolders, offlineFiles, offlineFolders,
  enterOffline, offlineWorkspace, rememberOfflineFile, rememberOfflineFolder, retireReconciledFiles,
} from "./p4-workspace-scan";
import { activityApi } from "./activity";

afterEach(() => { localStorage.clear(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const owner = {user: "alice", port: "server:1666", client: "one", root: "C:\\Sample"};
it.each([{client: "two"}, {port: "other:1666"}, {user: "bob"}])("isolates reminders from %o on a shared Windows root", difference => {
  vi.stubGlobal("navigator", {userAgent: "Windows"});
  enterOffline(owner.root, owner);
  const workspace = offlineWorkspace("c:/SAMPLE");
  expect(workspace).toEqual({...owner, root: "c:/SAMPLE"});
  rememberOfflineFile(workspace, "art/a");
  rememberOfflineFolder(workspace, "docs");
  const other = {...owner, ...difference};
  expect(offlineFiles(other)).toEqual([]);
  expect(offlineFolders(other)).toEqual([]);
  forgetOfflineFolders(other, [owner.root]);
  expect(offlineFiles(owner)).toEqual(["art/a"]);
  expect(offlineFolders(owner)).toHaveLength(2);
  retireReconciledFiles(owner, ["C:\\Sample\\ART\\a"], [owner.root]);
  expect(offlineFolders(workspace)).toEqual([]);
});

it("keeps legacy and pre-discovery reminders unbound until explicitly assigned", () => {
  vi.stubGlobal("navigator", {userAgent: "Windows"});
  localStorage.setItem("p4rrot.edits.C:\\Sample", JSON.stringify(["art/a"]));
  localStorage.setItem("p4rrot.review.C:\\Sample", JSON.stringify(["C:\\Sample\\docs"]));
  const unbound = offlineWorkspace("c:/sample");
  rememberOfflineFile(unbound, "art/b");
  enterOffline(owner.root, owner);
  expect(offlineFolders(owner)).toEqual([]);
  expect(offlineFiles(unbound)).toEqual(["art/a", "art/b"]);
  assignOfflineReminders(owner);
  expect(offlineFiles(owner)).toEqual(["art/a", "art/b"]);
  expect(offlineFolders(owner)).toHaveLength(2);
  expect(offlineFolders(unbound)).toEqual([]);
  expect(localStorage.getItem("p4rrot.review.C:\\Sample")).toBeNull();
  expect(localStorage.getItem("p4rrot.edits.C:\\Sample")).toBeNull();
});

it("folds Windows scopes by path component and preserves sibling names", () => {
  vi.stubGlobal("navigator", {userAgent: "Windows"});
  const root = "W:\\project";
  const folders = addScanFolders(root, ["W:\\project\\Art\\models"], ["w:/PROJECT/art", "W:\\project\\Artist"]);
  expect(folders).toEqual(["w:/PROJECT/art", "W:\\project\\Artist"]);
  expect(addScanFolders(root, [], ["W:\\project-other", "W:\\project\\art"])).toBeNull();
  expect(addScanFolders(root, [], ["w:/project/../outside"])).toBeNull();
});

it("stops a native scan once when closing the scan dialog", async () => {
  vi.useFakeTimers();
  const cancel = vi.spyOn(activityApi, "cancel").mockResolvedValue(true);
  const controller = new AbortController();
  let finish!: () => void;
  const read = abortableScan(controller.signal, "test-scan", () => new Promise<void>(resolve => {finish = resolve;}));
  controller.abort();
  await vi.advanceTimersByTimeAsync(100);
  expect(cancel.mock.calls).toEqual([["test-scan"]]);
  finish();
  await read;
  await vi.advanceTimersByTimeAsync(250);
  expect(cancel).toHaveBeenCalledTimes(1);
});
