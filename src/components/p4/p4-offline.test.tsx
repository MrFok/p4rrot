// @vitest-environment jsdom
import { TooltipProvider } from "@/components/ui/tooltip";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { setLanguagePreference } from "@/i18n";
import { forgetOfflineFolders, offlineFiles, offlineFolders } from "@/lib/p4-workspace-scan";
import { offlineSnapshot, rememberDetail } from "@/lib/p4-offline-history";
import { OfflineHistory } from "./p4-offline-history";
import { P4Offline } from "./p4-offline";

const api = vi.hoisted(() => ({ path: "/work", setView: vi.fn(), offlineList: vi.fn(), offlineEdit: vi.fn(), reconnectAndReview: vi.fn() }));
vi.mock("@/components/ui/resizable", () => ({ ResizablePanelGroup: ({ children }: {children: ReactNode}) => <div>{children}</div>, ResizablePanel: ({ children }: {children: ReactNode}) => <div>{children}</div>, ResizableHandle: () => null }));
vi.mock("@/lib/p4", () => ({ p4Api: api }));
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => api }));
vi.mock("@/state/workspace-context", () => ({
  useWorkspacePick: () => ({ activeTab: { kind: "repo", path: api.path } }),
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
    await render("C:/Two");
    expect(button("logo.png")).toBeUndefined();
    expect(container.textContent).not.toContain("art\\logo.png");
    await render("c:/ONE");
    expect(button("logo.png")).toBeDefined();
    expect(container.textContent).toContain("art\\logo.png");
    exists = false;
    await refresh();
    expect(container.textContent).not.toContain("art\\logo.png");
    exists = true;
    await refresh();
    await act(async () => button("logo.png")!.click());
    folder = "renamed";
    await refresh();
    expect(container.textContent).not.toContain("art\\logo.png");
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
      await act(async () => root.render(<OfflineHistory key={key} root="/history" />));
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
