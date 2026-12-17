import { useCallback, useRef } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";
import { t } from "@/i18n";
import { normalizeRepoPath } from "@/lib/format";
import { workspaceApi } from "@/lib/workspace";
import { useActivityActions } from "./activity-context";
import { reportError } from "./repository-error";
import { findRepoTab, placeOpenedRepoTab, tabFromPath } from "./session";
import { useWorkspacePick } from "./workspace-context";

export function usePerforceNavigation() {
  const { tabsRef, commitTabs, commitActiveTabId } = useWorkspacePick(["tabsRef", "commitTabs", "commitActiveTabId"]);
  const { runActivity } = useActivityActions();
  const openingPathsRef = useRef(new Set<string>());
  const openWorkspace = useCallback((path: string) => {
    const tab = findRepoTab(tabsRef.current, path, "perforce") ?? tabFromPath(path, undefined, "perforce");
    const next = placeOpenedRepoTab(tabsRef.current, tab);
    if (next !== tabsRef.current) commitTabs(next);
    commitActiveTabId(tab.id);
  }, [tabsRef, commitTabs, commitActiveTabId]);

  const openFolder = useCallback(async () => {
    const path = await open({ directory: true, multiple: false, title: t("operations.open_local_repository") });
    if (typeof path !== "string") return;
    const pendingKey = normalizeRepoPath(path);
    if (openingPathsRef.current.has(pendingKey)) return;
    openingPathsRef.current.add(pendingKey);
    try {
      const detected = await runActivity(t("operations.opening_repository"), path, () =>
        workspaceApi.detectRepository(path),
      );
      if (detected.kind === "perforce") {
        openWorkspace(detected.connection.root || path);
        return;
      }
      toast.error(t("operations.no_git_repository_or_perforce_workspace_found_at", { value: path }));
    } catch (error) {
      reportError(error);
    } finally {
      openingPathsRef.current.delete(pendingKey);
    }
  }, [openWorkspace, runActivity]);

  return { openWorkspace, openFolder };
}
