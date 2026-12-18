import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AppHeader } from "@/components/app-header";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguagePreference } from "@/i18n";

const tab = { id: "project", kind: "repo", vcs: "perforce", name: "Project", path: "project" };
vi.mock("@/state/use-workspace-actions", () => ({
  useWorkspaceActions: () => ({ activeTab: tab, activeTabId: tab.id, tabs: [tab] }),
}));
vi.mock("@/state/workspace-context", () => ({ useWorkspacePick: () => ({ prefs: { editorId: "system" } }) }));
vi.mock("@/components/p4/p4-header", () => ({ P4Header: () => <button>Sync</button> }));
vi.mock("@/components/activity-meter", () => ({ ActivityMeter: () => null }));
vi.mock("@/components/window-controls", () => ({ WindowControls: () => null }));

it("keeps Perforce actions and diagnostics in the header without a workspace editor picker", () => {
  setLanguagePreference("en");
  const header = renderToStaticMarkup(<TooltipProvider><AppHeader /></TooltipProvider>);
  expect(header).toContain("Sync");
  expect(header).toContain('aria-label="Open logs folder"');
  expect(header).not.toContain('aria-label="Open in editor"');
  expect(header).not.toContain('aria-label="Choose default editor and open"');
});
