// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { AppHeader } from "@/components/app-header";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguagePreference, t } from "@/i18n";
import { diagnosticsApi } from "@/lib/diagnostics";
import { formatSyncCounts } from "@/lib/p4";
import { notificationScope, notifySync as publish } from "@/lib/sync-notifications";
import type { P4Connection } from "@/types/p4";

const tab = { id: "project", kind: "repo", vcs: "perforce", name: "Project", path: "project" };
let client: string;
function workspace(user: string): P4Connection {
  return { client: "shared", user, port: "example:1666", root: "/workspace", charset: "", server: "", stream: null };
}
function notifySync(kind: Parameters<typeof publish>[0], message: string, user: string) {
  publish(kind, message, notificationScope(workspace(user)));
}
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => ({ connection: workspace(client) }) }));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/state/use-workspace-actions", () => ({
  useWorkspaceActions: () => ({ activeTab: tab, activeTabId: tab.id, tabs: [tab] }),
}));
vi.mock("@/state/workspace-context", () => ({ useWorkspacePick: () => ({ prefs: { editorId: "system" } }) }));
vi.mock("@/components/p4/p4-header", () => ({ P4Header: () => <button>Sync</button> }));
vi.mock("@/components/activity-meter", () => ({ ActivityMeter: () => null }));
vi.mock("@/components/window-controls", () => ({ WindowControls: () => null }));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  setLanguagePreference("en");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function showClient(name: string) {
  client = name;
  await act(async () => root.render(<TooltipProvider><AppHeader /></TooltipProvider>));
}

async function openNotifications() {
  const button = host.querySelector<HTMLButtonElement>(`button[aria-label="${t("desktop.appHeader.notifications")}"]`)!;
  await act(async () => button.click());
  return document.querySelector<HTMLElement>('[role="dialog"]')!;
}

it("keeps Perforce actions in the header and moves logs into the empty notification panel", async () => {
  const openLogs = vi.spyOn(diagnosticsApi, "openDirectory").mockRejectedValue(new Error("Unavailable"));
  await showClient("empty");
  expect(host.textContent).toContain("Sync");
  expect(host.innerHTML).not.toContain("Open logs folder");
  expect(host.innerHTML).not.toContain('aria-label="Open in editor"');
  expect(host.innerHTML).not.toContain('aria-label="Choose default editor and open"');

  const panel = await openNotifications();
  expect(panel.textContent).toContain(t("desktop.appHeader.no_notifications"));
  const logs = panel.querySelector("button")!;
  expect(logs.textContent).toBe("Open logs folder");
  await act(async () => logs.click());
  expect(openLogs).toHaveBeenCalledOnce();
  expect(toast.error).toHaveBeenCalledWith(t("desktop.diagnosticsSettings.could_not_open_the_diagnostics_folder_try_again"));
});

it("shows recent results newest first and keeps late completions with their original client", async () => {
  notifySync("success", formatSyncCounts({ updated: 2, added: 1, deleted: 3 }), "first");
  await showClient("first");
  const panel = await openNotifications();
  await act(async () => {
    notifySync("success", formatSyncCounts({ updated: 0, added: 0, deleted: 0 }), "first");
    notifySync("warning", "Skipped a writable file", "first");
    notifySync("info", "Cancelled", "first");
  });
  expect(Array.from(panel.querySelectorAll("li"), row => row.textContent)).toMatchObject([
    expect.stringContaining("Cancelled"),
    expect.stringContaining("Skipped a writable file"),
    expect.stringContaining("Up to date"),
    expect.stringContaining("Updated 2 files, added 1 file, deleted 3 files."),
  ]);
  await showClient("second");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  const other = await openNotifications();
  await act(async () => {
    notifySync("error", "Sync failed", "first");
    for (let i = 0; i < 12; i++) notifySync("success", `Result #${i}.`, "second");
  });
  expect(other.querySelectorAll("li")).toHaveLength(10);
  expect(other.textContent).not.toContain("Result #1.");
  expect(other.textContent).not.toContain("Sync failed");
  await showClient("first");
  const reopened = await openNotifications();
  expect(reopened.querySelector("li")?.textContent).toContain("Sync failed");
  expect(reopened.textContent).not.toContain("Result #");
});
