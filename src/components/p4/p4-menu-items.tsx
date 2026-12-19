import { CopyIcon, ExternalLinkIcon, FolderOpenIcon, FileDiffIcon, HistoryIcon } from "lucide-react";
import { toast } from "sonner";
import type { ReactElement } from "react";
import { ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { HoverTip } from "@/components/ui/tooltip";
import { useWorkspaceSelect } from "@/state/workspace-context";
import { openFileWindow, type FileWindowTarget } from "@/lib/p4-file-window";
import { useTranslation } from "@/i18n";
import { p4Api } from "@/lib/p4";
import { gitApi } from "@/lib/git";
import { openExternalDiff } from "@/lib/diff-tools";
import { showTree } from "@/lib/p4-navigation";
import { openP4File } from "@/lib/p4-open-file";
import { useP4Pick } from "@/state/p4-context";
import type { P4FileSource } from "@/types/p4";

export function HistoryRowTrigger({ description, path, children }: {
  description: string;
  path?: string;
  children: ReactElement;
}) {
  const { t } = useTranslation();
  return <HoverTip className="max-w-lg" label={
    <span className="max-h-[50vh] min-w-0 overflow-auto leading-relaxed whitespace-pre-wrap wrap-anywhere">
      {description.trim() || t("p4.noDescription")}
      {path && <span className="mt-1 block font-mono text-[11px] opacity-80">{path}</span>}
    </span>
  }>
    <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
  </HoverTip>;
}

export function CopyItem({ value, label }: { value: string; label: string }) {
  const { t } = useTranslation();
  return <ContextMenuItem disabled={!value} onSelect={async () => {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(t("p4.copyDone"));
    } catch {
      toast.error(t("p4.couldNotCopy"));
    }
  }}><CopyIcon />{label}</ContextMenuItem>;
}

export function ChangeItems({ id, description, submitted = true }: { id: string; description: string; submitted?: boolean }) {
  const { t } = useTranslation();
  const { setView, selectSubmitted } = useP4Pick(["setView", "selectSubmitted"]);
  return <>
    {submitted && <ContextMenuItem onSelect={() => {
      setView("submitted");
      void selectSubmitted(id);
    }}><ExternalLinkIcon />{t("p4.history.openChange")}</ContextMenuItem>}
    <CopyItem value={id} label={t("p4.copyChangelist")} />
    <CopyItem value={description} label={t("p4.copyDescription")} />
  </>;
}

export function FileItems({ path, source, onHistory, onCompareShelf }: {
  path: string;
  source?: P4FileSource;
  onHistory?: () => void;
  onCompareShelf?: (source: Extract<P4FileSource, { kind: "shelf" }>) => void;
}) {
  const { t } = useTranslation();
  const { connection, offline, disconnected } = useP4Pick(["connection", "offline", "disconnected"]);
  const canLocate = !offline && !disconnected;
  const prefs = useWorkspaceSelect(state => state.prefs);
  const diff = source?.kind === "opened" || source?.kind === "revision" || source?.kind === "shelf" ? source : null;
  function openWindow(target: FileWindowTarget) {
    void openFileWindow(connection, target, prefs).catch(() => toast.error(t("p4.viewFailed")));
  }
  async function revealWorkspaceFile() {
    if (!connection) return;
    try {
      const local = path.startsWith("//") ? (await p4Api.locate(connection, path)).local : path;
      if (!local) return toast.error(t("p4.thatPathIsNotInThisWorkspace"));
      await gitApi.revealInFileManager(local);
    } catch {
      toast.error(t("p4.thatPathIsNotInThisWorkspace"));
    }
  }
  return <>
    <ContextMenuItem onSelect={() => {
      onHistory?.();
      showTree(path.startsWith("//") ? "depot" : "workspace", path);
    }}>
      <HistoryIcon />{t("p4.fileHistoryAction")}
    </ContextMenuItem>
    {connection && <ContextMenuItem onSelect={() => openWindow({ kind: "history", path })}>
      <ExternalLinkIcon />{t("p4.historyWindow")}
    </ContextMenuItem>}
    {connection && diff && <ContextMenuItem onSelect={() => openWindow(diff)}>
      <ExternalLinkIcon />{t("p4.diffWindow")}
    </ContextMenuItem>}
    {connection && source && <ContextMenuItem onSelect={() => {
      void openExternalDiff({ kind: "perforce", connection, source })
        .catch(() => toast.error(t("p4.externalDiffFailed")));
    }}><FileDiffIcon />{t("p4.externalDiff")}</ContextMenuItem>}
    {connection && source?.kind === "shelf" && onCompareShelf && <ContextMenuItem onSelect={() => onCompareShelf(source)}>
      <FileDiffIcon />{t("p4.diffWorkspace")}
    </ContextMenuItem>}
    {connection && source?.kind === "revision" && <ContextMenuItem onSelect={() => {
      void openExternalDiff({ kind: "perforce", connection, source: { kind: "compare", request: {
        path, base: { kind: "revision", depotPath: source.path, revision: source.revision }, head: { kind: "workspace" },
      } } }).catch(() => toast.error(t("p4.externalDiffFailed")));
    }}><FileDiffIcon />{t("p4.diffWorkspace")}</ContextMenuItem>}
    {connection && <ContextMenuItem disabled={!canLocate && path.startsWith("//")} onSelect={() => void openP4File(connection, { kind: "opened", path })}>
      <ExternalLinkIcon />{t("git-files.openEditor")}
    </ContextMenuItem>}
    {source && path.startsWith("//") && <ContextMenuItem disabled={!canLocate} onSelect={() => void revealWorkspaceFile()}>
      <FolderOpenIcon />{t("p4.fileExplorer")}
    </ContextMenuItem>}
    {source?.kind === "revision" && <CopyItem value={path + "#" + source.revision} label={t("p4.copyRevision")} />}
    <CopyItem value={path} label={t("p4.copyFilePath")} />
  </>;
}
