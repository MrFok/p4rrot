import { offlineFolders, watchOfflineEdits } from "@/lib/p4-workspace-scan";
import { useSyncExternalStore } from "react";
import { P4WorkspaceActions } from "@/components/p4/p4-workspace-actions";
import { RepositoryActions, RepositoryRefButton, ToolbarButton } from "@/components/repository-toolbar";
import { t, useTranslation } from "@/i18n";
import { DownloadIcon, RefreshCwIcon, WifiIcon, WifiOffIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HoverTip } from "@/components/ui/tooltip";
import { useP4 } from "@/state/p4-context";
import { useSyncSelection } from "@/state/p4-sync-selection";

export function P4Header() {
  useTranslation();
  const p4 = useP4();
  const { connection, busy } = p4;
  const targets = useSyncSelection(connection);
  const syncHint = !targets ? t("p4.selectAFileOrFolder")
    : targets.length === 1 ? t("p4.syncSelection", { target: targets[0] })
    : t("p4.syncSelectedFiles", { count: targets.length });
  const needsReview = useSyncExternalStore(watchOfflineEdits, () => !!connection?.root &&
    (offlineFolders(connection).length > 0 || offlineFolders(connection.root).length > 0));
  const workspaceActions = {
    reconcile: () => void p4.reconcile(),
    clean: () => p4.openClean(),
    integrate: () => p4.openIntegration(),
    workspace: () => p4.setWorkspaceOpen(true),
    connection: () => p4.setConnectionOpen(true),
  };
  const unavailable = p4.offline || p4.disconnected;
  const client = connection?.client ?? p4.offlineContext?.client;
  return <div className="flex min-w-0 items-center gap-1.5">
    {needsReview && <Button size="xs" variant="outline" className="text-amber-600 dark:text-amber-400" disabled={busy || unavailable} onClick={workspaceActions.reconcile}>{t("p4.needsReview")}</Button>}
    {client ? <HoverTip label={t("p4.editWorkspace")}>
      <RepositoryRefButton disabled={busy || unavailable} onClick={() => p4.setWorkspaceOpen(true)}>{client}</RepositoryRefButton>
    </HoverTip> : null}
    <RepositoryActions>
      <HoverTip label={t("p4.refresh")}><ToolbarButton label={t("p4.refresh")} disabled={busy || p4.offline} onClick={() => connection ? void p4.refresh() : p4.reconnect()}><RefreshCwIcon /></ToolbarButton></HoverTip>
      <HoverTip label={syncHint}>
        <ToolbarButton label={t("p4.getLatest")} disabled={busy || unavailable || !targets} onClick={() => targets && void p4.sync(targets)}>
          <DownloadIcon />
        </ToolbarButton>
      </HoverTip>
      <P4WorkspaceActions renderAction={(action, label, icon) => (
        <HoverTip label={label}>
          <ToolbarButton label={label} disabled={busy || unavailable} onClick={workspaceActions[action]}>{icon}</ToolbarButton>
        </HoverTip>
      )} />
      {p4.offline ? (
        <Button size="xs" variant="outline" className="-me-px rounded-[calc(var(--toolbar-radius)-0.125rem)]" disabled={busy} onClick={p4.reconnectAndReview} title={t("p4.onlineReview")}>
          <WifiIcon />{t("p4.goOnline")}
        </Button>
      ) : (
        <HoverTip label={t("p4.workOffline")}><ToolbarButton label={t("p4.workOffline")} disabled={busy} onClick={p4.workOffline}><WifiOffIcon /></ToolbarButton></HoverTip>
      )}
    </RepositoryActions>
    {unavailable && <span role="status" className="flex items-center gap-1.5 text-xs text-status-warning">
      <WifiOffIcon className="size-4" />{t(p4.offline ? "p4.offline" : "p4.disconnected")}
    </span>}
  </div>;
}
