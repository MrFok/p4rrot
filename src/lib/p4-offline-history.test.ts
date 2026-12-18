// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { enterOffline } from "./p4-workspace-scan";
import { forgetOfflineHistory, loadOfflineHistory, saveOfflineHistory } from "./p4-offline-history";

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

it("loads old Windows casing, replaces stale aliases and clears history from any spelling", () => {
  vi.stubGlobal("navigator", {userAgent: "Windows"});
  const legacy = "p4rrot.history.v1.C:\\Sample";
  const saved = {pending: [], submitted: []};
  localStorage.setItem(legacy, JSON.stringify(saved));
  expect(loadOfflineHistory("c:/sample")).toEqual(saved);
  saveOfflineHistory("C:\\Sample", saved);
  expect(localStorage.getItem(legacy)).toBeNull();
  expect(localStorage.getItem("p4rrot.history.v1.c:\\sample")).toBeTruthy();
  localStorage.setItem(legacy, JSON.stringify(saved));
  forgetOfflineHistory("C:/SAMPLE");
  expect(loadOfflineHistory("C:\\Sample")).toBeNull();
});

it("saves bounded summaries with known revisions and actions but no local paths or identities", () => {
  const row = {
    id: "22", description: "a".repeat(1040), client: "private-client", user: "private-user",
    files: Array.from({ length: 300 }, (_, index) => ({ depotPath: "//depot/" + index, localPath: "private-path",
      action: index ? "private-text" : "edit", rev: "2", haveRev: 2, headRev: 3, detail: "private-status" })),
  };
  saveOfflineHistory("/work", { pending: [row], submitted: Array(120).fill(row) });
  expect(loadOfflineHistory("/other")).toBeNull();
  const snapshot = loadOfflineHistory("/work")!;
  expect(snapshot.pending[0].files[0]).toEqual({ depotPath: "//depot/0", action: "edit", rev: "2", haveRev: 2, headRev: 3 });
  expect(snapshot.pending[0].description).toHaveLength(1000);
  expect(snapshot.submitted).toHaveLength(100);
  expect(snapshot.submitted.flatMap(change => change.files)).toHaveLength(200);
  expect(JSON.stringify(localStorage)).not.toContain("private-");
  forgetOfflineHistory("/work");
  expect(loadOfflineHistory("/work")).toBeNull();
});

it("ignores malformed saved rows", () => {
  saveOfflineHistory("/work", { pending: [], submitted: [] });
  const key = localStorage.key(0)!;
  localStorage.setItem(key, JSON.stringify({ pending: [{ files: [null] }], submitted: [] }));
  expect(loadOfflineHistory("/work")).toBeNull();
  localStorage.setItem(key, "{");
  expect(loadOfflineHistory("/work")).toBeNull();
});

it("does not load another connection's saved paths at the same root", () => {
  enterOffline("/work", { root: "/work", port: "first", user: "alice", client: "ws" });
  saveOfflineHistory("/work", { pending: [], submitted: [{ id: "1", description: "edit", files: [{ depotPath: "//private/a" }] }] });
  enterOffline("/work", { root: "/work", port: "second", user: "alice", client: "ws" });
  expect(loadOfflineHistory("/work")).toBeNull();
});
