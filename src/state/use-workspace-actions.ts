import { useWorkspacePick } from "./workspace-context";
import { reorderAppTabs, WELCOME_TAB_ID } from "./session";
import { reportError } from "./repository-error";
import { gitApi } from "@/lib/git";

export function useWorkspaceActions() {
  const { tabs, activeTab, activeTabId, commitActiveTabId, commitTabs, tabsRef } = useWorkspacePick([
    "tabs", "activeTab", "activeTabId", "commitActiveTabId", "commitTabs", "tabsRef",
  ]);

  function closeTab(id: string) {
    const index = tabsRef.current.findIndex(tab => tab.id === id);
    if (index < 0) return;
    const next = tabsRef.current.filter(tab => tab.id !== id);
    if (activeTabId === id) commitActiveTabId(next[Math.max(0, index - 1)]?.id ?? WELCOME_TAB_ID);
    commitTabs(next);
  }

  function launch(action: (path: string) => Promise<unknown>) {
    if (activeTab.kind === "repo") void action(activeTab.path).catch(reportError);
  }

  return {
    tabs, activeTab, activeTabId, closeTab, setActiveTab: commitActiveTabId,
    openWelcomeTab: () => commitActiveTabId(WELCOME_TAB_ID),
    closeRepo: () => closeTab(activeTabId),
    reorderTabs: (from: string, to: string, place: "before" | "after") =>
      commitTabs(reorderAppTabs(tabsRef.current, from, to, place)),
    openTerminal: () => launch(gitApi.openInTerminal),
    openInEditor: () => launch(gitApi.openInEditor),
    revealRepo: () => launch(gitApi.openInFileManager),
  };
}
