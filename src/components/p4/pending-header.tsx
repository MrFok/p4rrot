import type { PendingFile } from "./p4-pending-files";
import type { P4Changelist } from "@/types/p4";
import { changeSummary } from "@/lib/p4";
import { cn } from "@/lib/utils";
import { pendingColumns, pendingGrid } from "./pending-columns";
import { ChangeBadge } from "@/components/p4/change-badge";
import type { ReactNode } from "react";
import { ChevronDownIcon, HistoryIcon, PlusIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { PreviewToggle } from "./p4-preview-controls";

export function PendingHeader({ filter, changeFilter, showHistory, onToggleHistory, onCreate, diffHidden, onTogglePreview, extra, history }: {
  filter: string;
  changeFilter: (value: string) => void;
  showHistory?: boolean;
  onToggleHistory?: () => void;
  onCreate?: () => void;
  diffHidden: boolean;
  onTogglePreview: () => void;
  extra?: ReactNode;
  history?: boolean;
}) {
  const { t } = useTranslation();
  return <>
    <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between border-b px-2 py-1">
      <span className="text-sm font-medium">{t(history ? "p4.submitted" : "p4.pending")}</span>
      {extra}
      <Button type="button" className="ml-auto" disabled={!onToggleHistory} size="icon-xs" variant={showHistory ? "secondary" : "ghost"} aria-pressed={showHistory} title={t("p4.splitHistory")} aria-label={t("p4.splitHistory")} onClick={onToggleHistory}><HistoryIcon /></Button>
      <Button type="button" size="icon-xs" variant="ghost" title={t("p4.newChangelist")} aria-label={t("p4.newChangelist")} disabled={!onCreate} onClick={onCreate}>
        <PlusIcon />
      </Button>
      <PreviewToggle panel="p4-diff" hidden={diffHidden} onToggle={onTogglePreview} />
    </div>
    <div className="flex items-center gap-1 border-b p-2">
      <input type="search" className="min-w-0 flex-1 rounded border px-2 py-1 text-xs"
        aria-label={t(history ? "p4.searchCache" : "p4.filterPending")} placeholder={t(history ? "p4.searchCache" : "p4.filterPending")}
        value={filter} onChange={event => changeFilter(event.target.value)} />
      {filter && <Button size="xs" variant="ghost" onClick={() => changeFilter("")}>{t("p4.clearPending")}</Button>}
    </div>
  </>;
}

export function PendingChangeHeader({ change, files, user, open, active, onToggle, onSelect, onEdit }: {
  change: Pick<P4Changelist, "id" | "description"> & Partial<Pick<P4Changelist, "shelved" | "stream">>;
  files: PendingFile[];
  user: string;
  open: boolean;
  active: boolean;
  onToggle: () => void;
  onSelect: () => void;
  onEdit?: () => void;
}) {
  const { t } = useTranslation();
  const summary = changeSummary(change.description) || (change.id === "default"
    ? t("p4.changeDialog.openedFiles", { count: files.length })
    : t("p4.noDescription"));
  return (
    <>
      <button
        type="button"
        className="flex size-7 shrink-0 items-center justify-center"
        aria-expanded={open}
        aria-label={open ? t("p4.collapseChangelist") : t("p4.expandChangelist")}
        onClick={onToggle}
      >
        <ChevronDownIcon
          className={cn(
            "size-3.5 text-muted-foreground transition-transform",
            !open && "-rotate-90",
          )}
        />
      </button>
      <button
        type="button"
        style={pendingGrid}
        className={cn(pendingColumns, "min-w-0 flex-1 py-1.5 text-start [&>:first-child]:overflow-hidden")}
        aria-current={active ? "true" : undefined}
        aria-keyshortcuts={onEdit ? "F2" : undefined}
        title={onEdit ? t("p4.editChangelist") : change.description}
        onDoubleClick={onEdit}
        onKeyDown={event => {
          if (onEdit && event.key === "F2" && !event.defaultPrevented && !event.repeat &&
              !event.nativeEvent.isComposing && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            onEdit();
          }
        }}
        onClick={onSelect}
      >
        <ChangeBadge id={change.id} opened={files.length > 0 || !!change.stream} shelved={change.shelved} conflict={files.some(file => file.status === "conflict")} />
        <span className="truncate text-muted-foreground" title={user}>{user}</span>
        <span className="truncate" title={change.description.trim() || summary}>{summary}</span>
      </button>
    </>
  );
}
