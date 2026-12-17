// @vitest-environment jsdom
import { TooltipProvider } from "@/components/ui/tooltip";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { setLanguagePreference } from "@/i18n";
import { forgetOfflineFolders, offlineFiles, offlineFolders } from "@/lib/p4-workspace-scan";
import { P4Offline } from "./p4-offline";

const api = vi.hoisted(() => ({ setView: vi.fn(), offlineList: vi.fn(), offlineEdit: vi.fn(), reconnectAndReview: vi.fn() }));
vi.mock("@/components/ui/resizable", () => ({ ResizablePanelGroup: ({ children }: {children: ReactNode}) => <div>{children}</div>, ResizablePanel: ({ children }: {children: ReactNode}) => <div>{children}</div>, ResizableHandle: () => null }));
vi.mock("@/lib/p4", () => ({ p4Api: api }));
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => api }));
vi.mock("@/state/workspace-context", () => ({
  useWorkspacePick: () => ({ activeTab: { kind: "repo", path: "/work" } }),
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
