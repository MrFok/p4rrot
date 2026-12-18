// @vitest-environment jsdom
import { TooltipProvider } from "@/components/ui/tooltip";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { setLanguagePreference } from "@/i18n";
import { forgetOfflineFolders, offlineFiles, offlineFolders } from "@/lib/p4-workspace-scan";
import { offlineSnapshot, rememberDetail } from "@/lib/p4-offline-history";
import { OfflineHistory } from "./p4-offline-history";

import { P4TreeCacheProvider, useTreeCache } from "./p4-tree-cache";
import { FileRevisionNumbers } from "./file-revision-numbers";
import { fileDecoration } from "./file-status-icon";
import { P4Offline } from "./p4-offline";

const api = vi.hoisted(() => ({ path: "/work", setView: vi.fn(), offlineList: vi.fn(), offlineEdit: vi.fn(), reconnectAndReview: vi.fn() }));
vi.mock("@/components/ui/resizable", () => ({ ResizablePanelGroup: ({ children }: {children: ReactNode}) => <div>{children}</div>, ResizablePanel: ({ children }: {children: ReactNode}) => <div>{children}</div>, ResizableHandle: () => null }));
vi.mock("@/state/use-panel-group-layout", () => ({ usePanelGroupLayout: () => ({}) }));
vi.mock("@/lib/p4", async original => ({ ...await original<typeof import("@/lib/p4")>(), p4Api: api }));
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => api }));
vi.mock("@/state/workspace-context", () => ({
  useWorkspaceSelect: () => "depotFirst",
  useWorkspacePick: () => ({ p4PendingExpanded: {}, activeTab: { kind: "repo", path: api.path } }),
}));

it("tracks only successful offline edits and blocks reconnect until the local write finishes", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  const container = document.createElement("div");
  const root = createRoot(container);
  const button = (label: string) => [...container.querySelectorAll("button")].find(item => item.textContent === label)!;
  api.offlineList.mockResolvedValueOnce([{ name: "art", path: "art", dir: true }])
    .mockResolvedValueOnce([{ name: "logo.png", path: "art/logo.png", dir: false, status: "readonly" }]);
  let complete!: () => void;
  api.offlineEdit.mockRejectedValueOnce(new Error("Access denied"))
    .mockReturnValueOnce(new Promise<void>(resolve => { complete = resolve; }));
  try {
    await act(async () => root.render(<TooltipProvider><P4Offline /></TooltipProvider>));
    await act(async () => button("art").click());
    await act(async () => button("logo.png").click());
    await act(async () => button("Check out").click());
    expect(api.offlineEdit).toHaveBeenCalledExactlyOnceWith("/work", "art/logo.png");
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(offlineFolders("/work")).toEqual([]);

    await act(async () => button("Check out").click());
    expect(button("Reconnect and review").disabled).toBe(true);
    await act(async () => complete());
    expect(container.textContent).toContain("Needs reconciliation");
    expect(offlineFolders("/work")).toEqual(["/work/art"]);
    expect(offlineFolders("/elsewhere")).toEqual([]);
    expect(api.reconnectAndReview).not.toHaveBeenCalled();
    await act(async () => button("Reconnect and review").click());
    expect(api.reconnectAndReview).toHaveBeenCalledOnce();
    expect(offlineFiles("/work")).toEqual(["art/logo.png"]);
    forgetOfflineFolders("/work", ["/work/other"]);
    expect(offlineFiles("/work")).toEqual(["art/logo.png"]);
    forgetOfflineFolders("/work", ["/work/art"]);
    expect(offlineFiles("/work")).toEqual([]);
  } finally {
    await act(async () => root.unmount());
    localStorage.clear();
    vi.unstubAllGlobals();
  }
});

it("restores navigation by Windows root and drops missing files and renamed folders", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal("navigator", { userAgent: "Windows" });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = async (path: string) => {
    api.path = path;
    await act(async () => root.render(<TooltipProvider><P4Offline /></TooltipProvider>));
  };
  const button = (name: string) => [...container.querySelectorAll("button")].find(item => item.textContent === name);
  const refresh = () => act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Refresh"]')!.click());
  let folder = "art";
  let exists = true;
  api.offlineList.mockImplementation(async (_root, dir) => dir
    ? exists ? [{ name: "logo.png", path: "art\\logo.png", dir: false }] : []
    : [{ name: folder, path: folder, dir: true }]);
  try {
    await render("C:/One");
    await act(async () => button("art")!.click());
    await act(async () => button("logo.png")!.click());
    expect(container.querySelector('button[aria-label="Copy path"]')).not.toBeNull();
    expect(button("Depot")?.disabled).toBe(true);
    await render("C:/Two");
    expect(button("logo.png")).toBeUndefined();
    expect(container.querySelector('button[aria-label="Copy path"]')).toBeNull();
    await render("c:/ONE");
    expect(button("logo.png")).toBeDefined();
    expect(container.querySelector('button[aria-label="Copy path"]')).not.toBeNull();
    exists = false;
    await refresh();
    expect(container.querySelector('button[aria-label="Copy path"]')).toBeNull();
    exists = true;
    await refresh();
    await act(async () => button("logo.png")!.click());
    folder = "renamed";
    await refresh();
    expect(container.querySelector('button[aria-label="Copy path"]')).toBeNull();
    folder = "art";
    await refresh();
    expect(button("logo.png")).toBeUndefined();
  } finally {
    api.path = "/work";
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("searches viewed paths before saving and after remount without a session", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  const container = document.createElement("div");
  const root = createRoot(container);
  const row = { id: "17", description: "update", files: [] };
  const viewed = rememberDetail([], { ...row, files: [{ depotPath: "//depot/Logo.png" }] });
  const cachedChanges = offlineSnapshot({ pending: [], submitted: [row] }, viewed);
  Object.assign(api, { view: "submitted", cachedChanges });
  const search = async (value: string) => {
    const input = container.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  try {
    for (const key of ["session", "saved"]) {
      await act(async () => root.render(<TooltipProvider><OfflineHistory key={key} root="/history" hidden={false} onTogglePreview={vi.fn()} onFile={vi.fn()} /></TooltipProvider>));
      await search("missing");
      expect(container.textContent).not.toContain("#17");
      await search("logo.png");
      expect(container.textContent).toContain("#17");
      if (key === "session") {
        await act(async () => container.querySelector("button")!.click());
        Object.assign(api, { cachedChanges: null });
      }
    }
  } finally {
    await act(async () => root.unmount());
    Object.assign(api, { view: undefined, cachedChanges: undefined });
    localStorage.clear();
  }
});

it("keeps cached file rows, selection and revisions but only lists current local paths", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  const container = document.createElement("div");
  const root = createRoot(container);
  const treeKey = { root: "/sample", user: "alex", client: "demo", port: "example", stream: null, server: "", charset: "" };
  const file = { depotPath: "//depot/demo/a.ts", localPath: "/sample/a.ts", status: "edit", action: "edit", detail: "", haveRev: 7, headRev: 9, shelved: false };
  const change = { id: "23", description: "Fix logo", files: [file], shelved: false };
  const offlineContext = {
    treeKey, selectedChange: "23", selectedFile: file.depotPath, selectedShelved: false,
    pending: new Map([["23", change]]), users: new Map([["23", "alex"]]), shelves: {},
  };
  Object.assign(api, { path: treeKey.root, offlineContext, view: "pending", cachedChanges: offlineSnapshot({ pending: [change], submitted: [] }) });
  api.offlineList.mockResolvedValue([{ name: "a.ts", path: "a.ts", dir: false }, { name: "new.ts", path: "new.ts", dir: false }]);
  function Fixture() {
    useTreeCache("workspace")!.set(treeKey, { epoch: 1, entries: {
      "": ["a.ts", "removed.ts"].map(name => ({
        name, dir: false, path: "/sample/" + name, p4Status: "edit", ruleIgnored: false,
        ...fileDecoration(file), suffix: <FileRevisionNumbers file={file} prefix="" />,
      })),
    } });
    return <P4Offline />;
  }
  try {
    await act(async () => root.render(<TooltipProvider><P4TreeCacheProvider><Fixture /></P4TreeCacheProvider></TooltipProvider>));
    const text = container.textContent;
    expect(text).toContain("a.ts7/9");
    expect(text).toContain("new.ts");
    expect(text).not.toContain("removed.ts");
    expect(text).not.toContain("//depot");
    const row = container.querySelector<HTMLButtonElement>('[role="listitem"] [aria-pressed="true"]')!;
    expect(row.textContent).toBe("a.ts#7/9");
    await act(async () => row.click());
    expect(container.querySelector('button[aria-label="Copy path"]')?.textContent).toBe("a.ts");
    expect([...container.querySelectorAll("button")].find(item => item.textContent === "Check out")?.disabled).toBe(false);
  } finally {
    await act(async () => root.unmount());
    Object.assign(api, { path: "/work", offlineContext: undefined, cachedChanges: undefined, view: undefined });
    vi.unstubAllGlobals();
  }
});
