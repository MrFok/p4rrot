import { useEffect } from "react";
import { ChangeItems, FileItems } from "./p4-menu-items";
import { revealFile } from "@/lib/p4-navigation";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { FileTextIcon, GitBranchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { ChangeBadge } from "@/components/p4/change-badge";
import { CommitMessage } from "@/components/commit-message";
import { AuthorAvatar } from "@/components/author-avatar";
import { FileRowsSkeleton } from "@/components/skeletons";
import { FileRevisionNumbers } from "./file-revision-numbers";
import { FileStatusIcon } from "@/components/p4/file-status-icon";
import { P4StreamName } from "./p4-path-labels";
import { HoverTip } from "@/components/ui/tooltip";
import { t, useTranslation } from "@/i18n";
import { formatAbsoluteTime, formatExactTime } from "@/lib/format";
import { depotBase, p4ActionStatus } from "@/lib/p4";
import { useWindowedRows } from "@/lib/use-windowed-rows";
import { cn } from "@/lib/utils";
import type { P4Changelist } from "@/types/p4";

async function copyText(value: string, success: string) {
  if (!value) {
    toast.error(t("p4.nothingToCopy"));
    return;
  }
  try {
    await navigator.clipboard.writeText(value);
    toast.success(success);
  } catch {
    toast.error(t("p4.couldNotCopy"));
  }
}

export function ChangeMetadata({ meta }: { meta: P4Changelist }) {
  useTranslation();
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-muted-foreground">
      <HoverTip label={t("p4.copyUser")}>
        <button
          type="button"
          className="inline-flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 hover:bg-muted hover:text-foreground"
          onClick={() => void copyText(meta.user, t("p4.copiedUser"))}
        >
          <AuthorAvatar vcs="perforce" name={meta.user} email="" className="size-4" />
          <span className="truncate">{meta.user}</span>
        </button>
      </HoverTip>
      {meta.time ? (
        <HoverTip label={formatExactTime(meta.time)}>
          <button
            type="button"
            className="shrink-0 rounded-md px-1 py-0.5 tabular-nums hover:bg-muted hover:text-foreground"
            onClick={() => void copyText(formatExactTime(meta.time), t("p4.copiedTime"))}
          >
            {formatAbsoluteTime(meta.time)}
          </button>
        </HoverTip>
      ) : null}
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <span className="inline-flex">
            <HoverTip label={t("p4.copyChangelist")}>
              <button
                type="button"
                className="shrink-0 rounded-md px-1 py-0.5 font-mono hover:bg-muted hover:text-foreground"
                onClick={() => void copyText(meta.id, t("p4.copiedChangelist"))}
              >
                <ChangeBadge id={meta.id} />
              </button>
            </HoverTip>
          </span>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ChangeItems id={meta.id} description={meta.description} submitted={meta.status === "submitted"} />
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}

const fileRowHeight = 26;

export function P4ChangeFiles({ detail, file, loading = false, binaryPath, onSelect, onOpen, onStream, onOverview, onVisible }: {
  detail: P4Changelist | null;
  file: string | null;
  loading?: boolean;
  binaryPath?: string;
  onSelect: (path: string) => void;
  onOpen?: (path: string, revision: string) => void;
  onStream?: () => void;
  onOverview?: () => void;
  onVisible?: (files: P4Changelist["files"]) => void;
}) {
  useTranslation();
  const count = detail?.files.length ?? 0;
  const windowed = onOverview && count > 100;
  const { viewportRef, viewport, start, end, before, after } = useWindowedRows(count, fileRowHeight);
  useEffect(() => {
    if (!windowed || !detail || !onVisible || !viewport) return;
    const rows = detail.files;
    let timer: number;
    function schedule() {
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!viewport?.clientHeight) return;
        const first = Math.floor(viewport.scrollTop / fileRowHeight);
        const last = Math.ceil((viewport.scrollTop + viewport.clientHeight) / fileRowHeight);
        onVisible?.(rows.slice(first, last));
      }, 160);
    }
    schedule();
    viewport.addEventListener("scroll", schedule, { passive: true });
    return () => { clearTimeout(timer); viewport.removeEventListener("scroll", schedule); };
  }, [windowed, viewport, detail, onVisible]);
  const files = windowed ? detail?.files.slice(start, end) : detail?.files;
  return (
    <div className="absolute inset-0 flex min-h-0 flex-col">
      {onOverview ? (
        <div className="flex shrink-0 items-center justify-between gap-2 border-b px-2 py-1 text-xs">
          <Button size="xs" variant="ghost" aria-pressed={!file} disabled={!detail}
            className="min-w-0 aria-pressed:bg-muted" onClick={onOverview}>
            <FileTextIcon /><span className="truncate">{t("p4.submittedOverview.title")}</span>
          </Button>
          {detail && <span className="truncate text-muted-foreground tabular-nums">
            {t("p4.submittedOverview.files", { count: detail.files.length })}
          </span>}
        </div>
      ) : detail && (
        <CommitMessage key={detail.id} className="border-b"
          message={detail.description || t("p4.changeNumber", { id: detail.id })}
          metadata={<ChangeMetadata meta={detail} />} />
      )}
      <div className="relative min-h-0 flex-1">
        {loading ? <FileRowsSkeleton fill /> : null}
        <div ref={windowed ? viewportRef : undefined} role="region" aria-label={t("p4.submittedOverview.changedFiles")}
          className={cn("absolute inset-0 overflow-auto p-1", onOverview && "overscroll-contain [overflow-anchor:none] [scrollbar-gutter:stable]", loading && "hidden")}>
          {onOverview && detail && !detail.files.length && !detail.stream && (
            <p className="p-2 text-xs text-muted-foreground">{t("p4.noFilesInThisChangelist")}</p>
          )}
          {detail?.stream && onStream ? <button type="button" className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted/70" onClick={onStream}>
            <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t("p4.streamWork.title")}</span>
            <P4StreamName path={detail.stream.path} />
          </button> : null}
          {windowed && <div aria-hidden style={{ height: before }} />}
          {detail && files?.map((item) => (
            <ContextMenu key={item.depotPath}><ContextMenuTrigger asChild>
            <button
              type="button"
              aria-current={file === item.depotPath || undefined}
              style={onOverview ? { height: fileRowHeight } : undefined}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-xs hover:bg-muted/70",
                file === item.depotPath && "p4-selected-row",
              )}
              onClick={event => {
                if (event.ctrlKey || event.metaKey) revealFile(item.depotPath);
                else onSelect(item.depotPath);
              }}
              onDoubleClick={() => onOpen?.(item.depotPath, item.rev)}
            >
              <FileStatusIcon status={item.status || p4ActionStatus(item.action)} />
              <span className="flex min-w-0 flex-1 items-center gap-1.5" title={item.depotPath}>
                <span className="min-w-0 truncate">{depotBase(item.depotPath)}</span>
                <FileRevisionNumbers file={{ rev: item.rev }} />
              </span>
              {item.binary || binaryPath === item.depotPath ? (
                <span className="shrink-0 text-muted-foreground">{t("p4.binary")}</span>
              ) : null}
            </button>
            </ContextMenuTrigger><ContextMenuContent>
              <FileItems path={item.depotPath} source={{ kind: "revision", path: item.depotPath, revision: item.rev }} />
              <ChangeItems id={detail.id} description={detail.description} submitted={detail.status === "submitted"} />
            </ContextMenuContent></ContextMenu>
          ))}
          {windowed && <div aria-hidden style={{ height: after }} />}
        </div>
      </div>
    </div>
  );
}
