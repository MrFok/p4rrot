import { useEffect, type ReactNode } from "react";
import { SendIcon, ArchiveRestoreIcon, ChevronDownIcon, GitBranchIcon, Trash2Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { useTranslation } from "@/i18n";
import { P4StreamName } from "./p4-path-labels";
import { p4DisplayError } from "@/lib/p4-operation-preview";
import { cn } from "@/lib/utils";
import type { PendingShelf } from "@/state/p4-session";

export function ShelfToggle({ exists, count, open, onToggle, ...props }: {
  exists: boolean;
  count: number | null;
  open: boolean;
  onToggle?: () => void;
} & React.ComponentProps<"button">) {
  const { t } = useTranslation();
  return (
    <button {...props} disabled={!onToggle} type="button" className="flex h-7 w-full items-center gap-1.5 rounded-md pr-2 pl-7 text-left hover:bg-muted/70" onClick={onToggle} aria-expanded={open}>
      <ChevronDownIcon className={cn("size-3.5 text-muted-foreground transition-transform", !open && "-rotate-90")} />
      <span className={cn("text-xs font-medium", exists && "text-violet-700 dark:text-violet-300")}>{t("p4.shelved")}</span>
      {count !== null ? <span className="tabular-nums text-xs text-muted-foreground">{count}</span> : null}
    </button>
  );
}

export function PendingShelfGroup({ id, exists, shelf, open, busy, load, canLoad = true, onToggle, onSubmit, onUnshelve, onDelete, onDeleteStream, onStream, children }: {
  id: string;
  exists: boolean;
  shelf?: PendingShelf;
  open: boolean;
  busy: boolean;
  load: (id: string, retry?: boolean) => Promise<void>;
  canLoad?: boolean;
  onToggle: () => void;
  onSubmit?: () => void;
  onUnshelve: () => void;
  onDelete: () => void;
  onDeleteStream?: () => void;
  onStream: (path: string) => void;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  useEffect(() => {
    if (open && exists && !shelf && canLoad) void load(id);
  }, [canLoad, exists, id, load, open, shelf]);
  const detail = shelf?.status === "ready" ? shelf.detail : undefined;
  const stream = detail?.shelvedStream;
  const count = detail ? detail.files.length + (stream ? 1 : 0) : exists ? null : 0;
  const header = <ShelfToggle exists={exists} count={count} open={open} onToggle={onToggle} />;
  return (
    <div>
      {exists ? <ContextMenu>
        <ContextMenuTrigger asChild>{header}</ContextMenuTrigger>
        <ContextMenuContent className="min-w-36">
          <ContextMenuItem disabled={busy || (detail && !detail.files.length)} onClick={onUnshelve}><ArchiveRestoreIcon />{t("p4.unshelve")}</ContextMenuItem>
          {onSubmit && <ContextMenuItem disabled={busy} onSelect={onSubmit}><SendIcon />{t("p4.submitShelf")}</ContextMenuItem>}
          <ContextMenuSeparator />
          <ContextMenuItem variant="destructive" disabled={busy} onClick={onDelete}><Trash2Icon />{t("p4.delete")}</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu> : header}
      {open && exists && !detail ? (
        shelf?.status === "error"
          ? <ShelfReadError message={shelf.message} retry={() => void load(id, true)} />
          : <p role="status" className="py-1 pl-12 text-xs text-muted-foreground">{t("p4.loading")}</p>
      ) : null}
      {open && stream ? <ContextMenu>
        <ContextMenuTrigger asChild>
          <button type="button" className="flex w-full items-center gap-2 rounded-md py-1.5 pl-9 pr-2 text-left text-xs hover:bg-muted/70" onClick={() => onStream(stream.path)}>
            <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{t("p4.streamWork.shelved")}</span>
            <P4StreamName path={stream.path} />
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent><ContextMenuItem variant="destructive" disabled={busy || !onDeleteStream} onClick={onDeleteStream}><Trash2Icon />{t("p4.delete")}</ContextMenuItem></ContextMenuContent>
      </ContextMenu> : null}
      {open && detail ? children : null}
    </div>
  );
}

export function ShelfReadError({ message, retry }: { message: string; retry: () => void }) {
  const { t } = useTranslation();
  return <div role="alert" className="flex items-center gap-2 px-3 py-1 text-xs">
    <span className="text-muted-foreground">{p4DisplayError(message)}</span>
    <Button type="button" size="xs" variant="ghost" onClick={retry}>{t("common.retry")}</Button>
  </div>;
}
