import { useState, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { fileDecoration } from "@/components/p4/file-status-icon";
import { FileRevisionNumbers } from "@/components/p4/file-revision-numbers";
import { FileStatusTip, fileStatusText } from "@/components/p4/file-status-tip";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import { HoverTip } from "@/components/ui/tooltip";
import { useTranslation } from "@/i18n";
import { depotBase, p4ActionStatus } from "@/lib/p4";
import { cn } from "@/lib/utils";
import { useWindowedRows } from "@/lib/use-windowed-rows";

const FILE_ROW_HEIGHT = 24;

import type { P4StatusFlags } from "@/types/p4";

export type PendingFile = P4StatusFlags & {
  depotPath: string;
  rev?: string;
  action: string;
  shelved: boolean;
  status: string;
  detail: string;
};

export type PendingDragFile = { change: string; path: string; shelved: boolean };

export function openedSelection(
  pending: { id: string; files: PendingFile[] }[],
  picked: ReadonlySet<string>,
  file: PendingDragFile,
  action: string,
) {
  const key = rowKey(file);
  const single = [{ change: file.change, path: file.path, action }];
  if (picked.size < 2 || !picked.has(key)) return single;
  const found: { change: string; path: string; action: string }[] = [];
  for (const change of pending) {
    for (const item of change.files) {
      if (item.shelved) continue;
      const row = { change: change.id, path: item.depotPath, shelved: false };
      if (!picked.has(rowKey(row))) continue;
      found.push({ change: change.id, path: item.depotPath, action: item.action });
    }
  }
  return found.length > 0 ? found : single;
}

export function PendingFiles({
  changeId,
  files,
  viewport,
  picked,
  selectedPath,
  selectedShelved,
  className,
  onSelect,
  onOpen,
  onPointerDown,
  onContextMenu,
  menu,
}: {
  changeId: string;
  files: PendingFile[];
  viewport?: HTMLDivElement | null;
  picked: ReadonlySet<string>;
  selectedPath: string | null;
  selectedShelved: boolean;
  className: string;
  onSelect: (event: MouseEvent, path: string) => void;
  onOpen?: (file: PendingDragFile) => void;
  onPointerDown?: (event: ReactPointerEvent, file: PendingDragFile) => void;
  onContextMenu?: (file: PendingDragFile) => void;
  menu?: (entry: PendingFile, file: PendingDragFile) => ReactNode;
}) {
  useTranslation();
  const windowed = useWindowedRows(files.length, FILE_ROW_HEIGHT, 12, 800, viewport);
  const virtual = viewport !== undefined && files.length >= 80;
  const visible = virtual ? files.slice(windowed.start, windowed.end) : files;
  return <div ref={virtual ? windowed.viewportRef : undefined}>
    {virtual && windowed.before > 0 ? <div aria-hidden style={{ height: windowed.before }} /> : null}
    {visible.map((file) => {
    const drag = { change: changeId, path: file.depotPath, shelved: file.shelved };
    const active =
      picked.size > 0
        ? picked.has(rowKey(drag))
        : file.depotPath === selectedPath && file.shelved === selectedShelved;
    const { icon, nameClassName } = fileDecoration({
      ...file,
      stale: file.stale ?? /^Not (latest|synced)$/m.test(file.detail),
      conflict: file.conflict ?? /^Needs resolve$/m.test(file.detail),
      otherOpen: file.otherOpen ?? /^Opened by /m.test(file.detail),
      otherLock: file.otherLock ?? /^Locked by (?!you$)/m.test(file.detail),
      ourLock: file.ourLock ?? /^Locked by you$/m.test(file.detail),
    }, file.action === "move/add" ? "add" : p4ActionStatus(file.action));
    const row = (
      <button
        type="button"
        aria-pressed={active}
        className={cn(
          "flex h-6 w-full items-center gap-2 rounded-md pr-2 text-left text-xs hover:bg-muted/70",
          className,
          active && "p4-selected-row",
        )}
        onClick={(event) => onSelect(event, file.depotPath)}
        onDoubleClick={() => onOpen?.(drag)}
        onPointerDown={(event) => onPointerDown?.(event, drag)}
        onContextMenu={() => onContextMenu?.(drag)}
      >
        {icon}
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={cn("min-w-0 truncate", nameClassName)}>{depotBase(file.depotPath)}</span>
          <FileRevisionNumbers file={file} />
        </span>
      </button>
    );
    const text = fileStatusText(file.depotPath, file.detail, file.action);
    const tip = text ? <FileStatusTip text={text} /> : undefined;
    const key = `${file.depotPath}:${file.shelved ? "shelf" : "open"}`;
    if (menu) {
      return (
        <PendingFileMenu key={key} content={() => menu(file, drag)}>
          <HoverTip className="max-w-lg" label={tip}>
            <ContextMenuTrigger asChild>{row}</ContextMenuTrigger>
          </HoverTip>
        </PendingFileMenu>
      );
    }
    return (
      <HoverTip key={key} className="max-w-lg" label={tip}>
        {row}
      </HoverTip>
    );
    })}
    {virtual && windowed.after > 0 ? <div aria-hidden style={{ height: windowed.after }} /> : null}
  </div>;
}

function PendingFileMenu({ children, content }: { children: ReactNode; content: () => ReactNode }) {
  const [open, setOpen] = useState(false);
  return <ContextMenu open={open} onOpenChange={setOpen}>
    {children}
    {open ? content() : null}
  </ContextMenu>;
}

export function rowKey(file: PendingDragFile) {
  return `${file.change}\n${file.path}\n${file.shelved ? "1" : "0"}`;
}
