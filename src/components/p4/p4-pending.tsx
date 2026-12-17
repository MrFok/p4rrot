import { usePanelGroupLayout } from "@/state/use-panel-group-layout";
import { onWorkspaceAction } from "@/lib/p4-navigation";
import { CopyItem, FileItems } from "./p4-menu-items";
import { useHistoryCache } from "./p4-tree-cache";
import { pendingGroups } from "@/lib/change-groups";
import { PendingRestoreShelfDialog } from "./p4-restore-shelf-dialog";
import { P4StreamName } from "./p4-path-labels";
import { P4StreamWorkDialog, P4StreamDiffDialog } from "@/components/p4/p4-stream-work";
import { PendingShelfGroup, ShelfReadError } from "@/components/p4/p4-pending-shelf";
import type { P4StreamDiffRequest } from "@/types/p4-stream-specs";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { LockIcon, LockOpenIcon, HistoryIcon, GitBranchIcon, ArchiveIcon, ArchiveRestoreIcon, ChevronDownIcon, CopyIcon, GitMergeIcon, Loader2Icon, PencilIcon, PlusIcon, SendIcon, Trash2Icon, Undo2Icon, UndoDotIcon } from "lucide-react";
import { toast } from "sonner";
import { ChangeBadge } from "@/components/p4/change-badge";
import { P4ChangeDialog, type ChangeDialogRequest } from "@/components/p4/p4-change-dialog";
import { PendingFiles, openedSelection, rowKey, type PendingFile, type PendingDragFile } from "@/components/p4/p4-pending-files";
import { P4Diff } from "@/components/p4/p4-diff";
import { PreviewToggle } from "./p4-preview-controls";
import { PresubmitReviewDialog } from "./p4-presubmit-review-dialog";
import { P4Resolve } from "@/components/p4/p4-resolve";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { changeSummary, p4ActionStatus } from "@/lib/p4";
import { cn } from "@/lib/utils";
import { useP4Pick } from "@/state/p4-context";
import { useP4PendingExpansion } from "@/state/use-p4-pending-expansion";
import { pendingChangeDescription } from "@/state/p4-session";
import type { P4Changelist } from "@/types/p4";
import { t, useTranslation } from "@/i18n";

export function P4Pending({ jump, onJumpHandled, showHistory, onToggleHistory }: { jump?: P4Changelist; onJumpHandled?: () => void; showHistory: boolean; onToggleHistory: () => void }) {
  const panels = usePanelGroupLayout("p4Pending");
  const [diffHidden, setDiffHidden] = useState(false);
  const { t } = useTranslation();
  const p4 = useP4Pick([
    "busy", "lockFiles", "connection", "createChange", "deleteChange", "deleteSelectedShelf",
    "description", "diff", "diffLoading", "dismissResolveRequest", "loadPendingShelf",
    "pending", "pendingShelves", "placeFiles", "resolveRequest", "revertPaths",
    "revertUnchanged", "saveChange", "selectChange", "selectFile", "selectedChange",
    "selectedFile", "selectedShelved", "shelveFiles", "shelveSelected", "submitChange",
    "submitShelf",
  ]);
  const cache = useHistoryCache()?.pending;
  const [saved] = useState(() => p4.connection ? cache?.get(p4.connection) : undefined);
  const [grouped, setGrouped] = useState(saved?.grouped ?? false);
  const [filter, setFilter] = useState(saved?.filter ?? "");
  const groups = pendingGroups(p4.pending, filter, grouped, id => {
    const shelf = p4.pendingShelves[id];
    return shelf?.status === "ready" ? shelf.detail.files : [];
  });
  const [removeStream, setRemoveStream] = useState<string | null>(null);
  const [overwrite, setOverwrite] = useState<{ ids: string[]; run: () => void; connection: typeof p4.connection } | null>(null);
  const [streamWorkOpen, setStreamWorkOpen] = useState(false);
  const [streamDiff, setStreamDiff] = useState<P4StreamDiffRequest | null>(null);
  const [creating, setCreating] = useState(false);
  const [changeDialog, setChangeDialog] = useState<ChangeDialogRequest | null>(null);
  const [deletingChange, setDeletingChange] = useState<string | null>(null);
  const [deleteFailed, setDeleteFailed] = useState(false);
  const {openChanges, shelvedOpen, setExpanded, setShelvedOpen} = useP4PendingExpansion(p4.connection?.root ?? "", p4.selectedChange);
  const [revertRequest, setRevertRequest] = useState<RevertRequest | null>(null);
  const [restore, setRestore] = useState<{id: string; files?: string[]; detail?: P4Changelist; connection: string} | null>(null);
  const connectionKey = JSON.stringify(p4.connection);
  const [review, setReview] = useState<{ change: P4Changelist; connectionKey: string } | null>(null);
  const restoring = restore?.connection === connectionKey ? restore : null;
  const [deletingShelf, setDeletingShelf] = useState(false);
  const [resolving, setResolving] = useState<{ change: string; path: string } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [fileViewport, setFileViewport] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!saved || !fileViewport || !p4.connection || !cache || cache.get(p4.connection) !== saved) return;
    cache.delete(p4.connection);
    if (!jump && saved.scrollTop) fileViewport.scrollTo({ top: saved.scrollTop });
  }, [cache, fileViewport, jump, p4.connection, saved]);
  const [dragKind, setDragKind] = useState<"open" | "shelf" | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const dragFiles = useRef<PendingDragFile[] | null>(null);
  const anchor = useRef<string | null>(null);
  const didDrag = useRef(false);
  const pointerDrag = useRef<(() => void) | null>(null);
  const currentResolve = resolving ?? p4.resolveRequest;
  const resolvingPath = currentResolve?.change === p4.selectedChange ? currentResolve.path : null;
  const changeToDelete = p4.pending.find((change) => change.id === deletingChange);
  const canDeleteChange = changeToDelete != null && !changeToDelete.shelved && !changeToDelete.stream && !changeToDelete.shelvedStream && changeToDelete.files.length === 0;
  const dialogChange = changeDialog ? p4.pending.find((change) => change.id === changeDialog.id) : null;

  const selected = groups.flatMap(group => group.changes).find(change => change.id === p4.selectedChange);
  const selectedShelf = p4.pendingShelves[p4.selectedChange];
  const needsShelf = selected?.shelved && (!p4.selectedFile || p4.selectedShelved);
  const { loadPendingShelf } = p4;
  useEffect(() => {
    if (selected && needsShelf && !selectedShelf) void loadPendingShelf(selected.id);
  }, [loadPendingShelf, needsShelf, selected, selectedShelf]);

  function openRestore(id: string, files?: string[]) {
    const shelf = p4.pendingShelves[id];
    setRestore({id, files, detail: shelf?.status === "ready" ? shelf.detail : undefined, connection: connectionKey});
  }

  function openChangeDialog(change: P4Changelist, mode: ChangeDialogRequest["mode"]) {
    setChangeDialog({
      id: change.id,
      connection: p4.connection,
      savedDescription: change.description,
      description: pendingChangeDescription(p4, change.id),
      mode,
    });
  }

  useEffect(() => onWorkspaceAction("submit", () => {
    if (!p4.busy && selected && (selected.files.length || selected.stream)) {
      setChangeDialog({ id: selected.id, connection: p4.connection, savedDescription: selected.description, description: pendingChangeDescription(p4, selected.id), mode: "submit" });
    }
  }), [p4, selected]);

  function closeResolution() {
    setResolving(null);
    if (p4.resolveRequest) p4.dismissResolveRequest(p4.resolveRequest.id);
  }

  function changeFilter(value: string) {
    setFilter(value);
    setPicked(new Set());
    anchor.current = null;
  }

  if (jump && filter) {
    setFilter("");
    setPicked(new Set());
  }

  useEffect(() => {
    if (!jump || !fileViewport) return;
    anchor.current = null;
    setExpanded(current => new Set(current).add(jump.id));
    const button = fileViewport.querySelector<HTMLButtonElement>(`[data-change="${jump.id}"] button + button`);
    button?.focus();
    button?.scrollIntoView?.({ block: "nearest" });
    onJumpHandled?.();
  }, [jump, fileViewport, onJumpHandled, setExpanded]);

  function toggleShelved(id: string) {
    setShelvedOpen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleChange(id: string) {
    if (openChanges.has(id)) {
      const remaining = collapseSelection(id, picked, anchor.current);
      setPicked(remaining.picked);
      anchor.current = remaining.anchor;
    }
    setExpanded((current) => {
      const next = new Set(current ?? openChanges);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function focusChange(id: string) {
    if (p4.resolveRequest) p4.dismissResolveRequest(p4.resolveRequest.id);
    setExpanded((current) => new Set(current ?? openChanges).add(id));
    if (id !== p4.selectedChange) setResolving(null);
    p4.selectChange(id);
  }

  function chooseFile(id: string, path: string, shelved: boolean) {
    if (p4.resolveRequest) p4.dismissResolveRequest(p4.resolveRequest.id);
    if (id !== p4.selectedChange) {
      setResolving(null);
    } else if (!shelved) {
      setResolving((current) => (current?.path === path ? current : null));
    }
    p4.selectFile(path, shelved, id);
  }

  function rowsInOrder() {
    const rows: PendingDragFile[] = [];
    for (const change of groups.flatMap(group => group.changes)) {
      if (!openChanges.has(change.id)) continue;
      for (const file of change.files) {
        if (!file.shelved) rows.push({ change: change.id, path: file.depotPath, shelved: false });
      }
      if (shelvedOpen.has(change.id)) {
        const shelf = p4.pendingShelves[change.id];
        if (shelf?.status === "ready") {
          for (const file of shelf.detail.files) rows.push({ change: change.id, path: file.depotPath, shelved: true });
        }
      }
    }
    return rows;
  }

  const reviewFiles = rowsInOrder().filter(row => row.change === p4.selectedChange);
  const reviewIndex = reviewFiles.findIndex(row => row.path === p4.selectedFile && row.shelved === p4.selectedShelved);
  function reviewFile(row: PendingDragFile | undefined) {
    return row && reviewIndex >= 0 ? () => chooseFile(row.change, row.path, row.shelved) : undefined;
  }

  function pickFile(event: MouseEvent, file: PendingDragFile) {
    if (didDrag.current) return;
    const key = rowKey(file);
    if (event.shiftKey && anchor.current) {
      const ordered = rowsInOrder().map(rowKey);
      const start = ordered.indexOf(anchor.current);
      const end = ordered.indexOf(key);
      if (start >= 0 && end >= 0) {
        const [from, to] = start < end ? [start, end] : [end, start];
        setPicked(new Set(ordered.slice(from, to + 1)));
        chooseFile(file.change, file.path, file.shelved);
        return;
      }
    }
    if (event.metaKey || event.ctrlKey) {
      setPicked(current => {
        const next = new Set(current);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        return next;
      });
    } else {
      setPicked(new Set([key]));
    }
    anchor.current = key;
    chooseFile(file.change, file.path, file.shelved);
  }

  useEffect(() => {
    return () => {
      pointerDrag.current?.();
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, []);

  function beginPointer(event: ReactPointerEvent, file: PendingDragFile) {
    if (event.button !== 0 || p4.busy) return;
    pointerDrag.current?.();
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let dragging = false;

    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (!dragging) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (dx * dx + dy * dy < 16) return;
        dragging = true;
        didDrag.current = true;
        const key = rowKey(file);
        const chosen = picked.has(key)
          ? rowsInOrder().filter((row) => row.shelved === file.shelved && picked.has(rowKey(row)))
          : [file];
        dragFiles.current = chosen.length > 0 ? chosen : [file];
        setDragKind(file.shelved ? "shelf" : "open");
        document.body.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
      }
      const next = highlightAt(ev.clientX, ev.clientY, dragFiles.current);
      setDropTarget((current) => (current === next ? current : next));
    };

    const finish = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      stop();
      const files = dragFiles.current;
      const target = dragging && ev.type === "pointerup" ? zoneAt(ev.clientX, ev.clientY) : null;
      dragFiles.current = null;
      setDragKind(null);
      setDropTarget(null);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
      window.setTimeout(() => {
        didDrag.current = false;
      }, 0);
      if (!dragging || !files || !target || !acceptsDrop(files, target.change, target.shelf)) return;
      if (target.shelf) {
        setShelvedOpen((current) => new Set(current).add(target.change));
        setExpanded((current) => new Set(current ?? openChanges).add(target.change));
      }
      setPicked(new Set());
      void p4.placeFiles(files, target.change, target.shelf);
    };

    const stop = () => {
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", finish, true);
      window.removeEventListener("pointercancel", finish, true);
      if (pointerDrag.current === stop) pointerDrag.current = null;
    };

    pointerDrag.current = stop;
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", finish, true);
    window.addEventListener("pointercancel", finish, true);
  }

  function selectMenuFile(file: PendingDragFile) {
    const key = rowKey(file);
    if (!picked.has(key)) {
      setPicked(new Set([key]));
      anchor.current = key;
    }
    chooseFile(file.change, file.path, file.shelved);
  }

  function rememberPending() {
    if (p4.connection) cache?.set(p4.connection, { filter, grouped, scrollTop: fileViewport?.scrollTop ?? 0 });
  }

  function openedMenu(entry: PendingFile, file: PendingDragFile) {
    const targets = openedSelection(groups.flatMap(group => group.changes), picked, file, entry.action);
    const canShelve = targets.some((item) => item.change !== "default");
    return (
      <ContextMenuContent className="min-w-44">
        <FileItems path={file.path} source={{ kind: "opened", path: file.path }} onHistory={rememberPending} />
        {file.change !== "default" && <CopyItem value={file.change} label={t("p4.copyChangelist")} />}
        <ContextMenuSeparator />
        <ContextMenuItem disabled={p4.busy} onSelect={() => void p4.lockFiles(targets, true)}><LockIcon />{t("p4.lock.action")}</ContextMenuItem>
        <ContextMenuItem disabled={p4.busy} onSelect={() => void p4.lockFiles(targets, false)}><LockOpenIcon />{t("p4.lock.unlock")}</ContextMenuItem>
        {entry.status === "conflict" ? (
          <>
            <ContextMenuItem
              disabled={p4.busy}
              onSelect={() => {
                chooseFile(file.change, file.path, false);
                setResolving({ change: file.change, path: file.path });
              }}
            >
              <GitMergeIcon />{t("p4.resolve")}</ContextMenuItem>
            <ContextMenuSeparator />
          </>
        ) : null}
        <ContextMenuItem disabled={p4.busy} onSelect={() => void p4.revertUnchanged({ paths: targets.map((item) => item.path) })}>
          <UndoDotIcon />{t("p4.revertUnchanged")}
        </ContextMenuItem>
        <ContextMenuItem
          variant="destructive"
          disabled={p4.busy}
          onClick={() => {
            setRevertRequest({
              paths: targets.filter((item) => p4ActionStatus(item.action) !== "add").map((item) => item.path),
              wipe: targets.filter((item) => p4ActionStatus(item.action) === "add").map((item) => item.path),
            });
          }}
        >
          <Undo2Icon />{t("p4.revert")}</ContextMenuItem>
        {canShelve ? (
          <ContextMenuItem
            disabled={p4.busy}
            onClick={() => {
              const ids = existingShelves(p4.pending, targets);
              if (ids.length) setOverwrite({ ids, connection: p4.connection, run: () => void shelveOpened(targets, ids) });
              else void shelveOpened(targets);
            }}
          >
            <ArchiveIcon />{t("p4.shelve")}</ContextMenuItem>
        ) : null}
      </ContextMenuContent>
    );
  }

  async function shelveOpened(files: { change: string; path: string }[], confirmed: string[] = []) {
    const shelve: (files: { change: string; path: string }[], ids: string[]) => Promise<boolean> = p4.shelveFiles;
    const ok = await shelve(files, confirmed);
    if (!ok) return;
    setShelvedOpen((current) => {
      const next = new Set(current);
      for (const file of files) {
        if (file.change !== "default") next.add(file.change);
      }
      return next;
    });
    setExpanded((current) => {
      const next = new Set(current ?? openChanges);
      for (const file of files) {
        if (file.change !== "default") next.add(file.change);
      }
      return next;
    });
    setPicked(new Set());
  }

  return (
    <>
      <ResizablePanelGroup {...panels} disabled={diffHidden} orientation="horizontal" className="min-h-0 min-w-0 flex-1">
        <ResizablePanel id="p4-pending-tree" defaultSize="42%" minSize="265px" maxSize="68%">
          <div className="absolute inset-0 flex min-h-0 flex-col">
            <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between border-b px-2 py-1">
              <span className="text-sm font-medium">{t("p4.pending")}</span>
              <Button size="xs" variant="ghost" disabled={!selected || !p4.connection || p4.busy} onClick={() => selected && setReview({ change: selected, connectionKey })}>{t("p4.review.action")}</Button>
              <Button type="button" className="ml-auto" size="icon-xs" variant={showHistory ? "secondary" : "ghost"} aria-pressed={showHistory} title={t("p4.splitHistory")} aria-label={t("p4.splitHistory")} onClick={onToggleHistory}><HistoryIcon /></Button>
              <Button type="button" size="xs" variant={grouped ? "secondary" : "ghost"} aria-pressed={grouped} onClick={() => setGrouped(!grouped)}>{t("p4.groupByCr")}</Button>
              <Button type="button" size="xs" variant="ghost" disabled={p4.busy} onClick={() => setCreating(true)}>
                <PlusIcon />{t("p4.new")}</Button>
              <PreviewToggle panel="p4-diff" hidden={diffHidden} onToggle={() => setDiffHidden(!diffHidden)} />
            </div>
            <div className="flex items-center gap-1 border-b p-2">
              <input type="search" className="min-w-0 flex-1 rounded border px-2 py-1 text-xs"
                aria-label={t("p4.filterPending")} placeholder={t("p4.filterPending")}
                value={filter} onChange={event => changeFilter(event.target.value)} />
              {filter && <Button size="xs" variant="ghost" onClick={() => changeFilter("")}>{t("p4.clearPending")}</Button>}
            </div>
            {filter && !groups.length && <p role="status" className="p-3 text-sm text-muted-foreground">{t("p4.noPendingMatches")}</p>}
            <div ref={setFileViewport} className={cn("min-h-0 flex-1 overflow-auto px-1 py-1", dragKind && "[&_*]:cursor-grabbing")}>
              <div>
              {groups.map(group => (
                <section key={group.key ?? "unlinked"}>
                  {grouped && <h3 className="flex items-center justify-between px-2 pt-3 pb-1 font-mono text-xs font-medium text-muted-foreground">{group.key ?? t("p4.noCr")}<span>{group.changes.length}</span></h3>}
                  {group.changes.map((change) => {
                    const changeOpened = change.files;
                    const shelf = p4.pendingShelves[change.id];
                    const summary = changeSummary(change.description);
                    const open = openChanges.has(change.id);
                    const active = change.id === p4.selectedChange;
                    const selectedPath = active ? p4.selectedFile : null;
                    const showShelf = open && change.id !== "default";
                    return (
                      <div key={change.id}>
                        <ContextMenu>
                          <ContextMenuTrigger asChild>
                            <div
                              className={cn(
                                "flex items-center rounded-md pr-2 hover:bg-muted/70",
                                active && !selectedPath && "bg-muted",
                                dropTarget === `open:${change.id}` && "bg-accent ring-1 ring-foreground/25 ring-inset",
                              )}
                              data-drop="open"
                              data-change={change.id}
                            >
                              <button
                                type="button"
                                className="flex size-7 shrink-0 items-center justify-center"
                                aria-expanded={open}
                                aria-label={open ? t("p4.collapseChangelist") : t("p4.expandChangelist")}
                                onClick={() => {
                                  if (didDrag.current) return;
                                  toggleChange(change.id);
                                }}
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
                                className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
                                onClick={() => {
                                  if (didDrag.current) return;
                                  focusChange(change.id);
                                }}
                              >
                                <ChangeBadge id={change.id} opened={changeOpened.length > 0 || !!change.stream} shelved={change.shelved} conflict={changeOpened.some(file => file.status === "conflict")} />
                                <span className="min-w-0 flex-1 truncate text-xs">{summary || t("p4.noDescription")}</span>
                              </button>
                            </div>
                          </ContextMenuTrigger>
                          <ContextMenuContent className="min-w-56">
                            <CopyItem value={change.description} label={t("p4.copyDescription")} />
                            {change.files.length > 0 && <CopyItem value={[...new Set(change.files.map(file => file.depotPath))].join("\n")} label={t("p4.copyFileList")} />}
                            <ContextMenuItem
                              disabled={p4.busy || changeOpened.length === 0 && !change.stream}
                              onClick={() => openChangeDialog(change, "submit")}
                            >
                              <SendIcon />{t("p4.submitChangelist")}
                            </ContextMenuItem>
                            <ContextMenuItem disabled={!p4.connection || p4.busy} onSelect={() => setReview({ change, connectionKey })}>
                              {t("p4.review.action")}
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                            <ContextMenuItem
                              disabled={p4.busy || change.id === "default" || changeOpened.length === 0 && !change.stream}
                              onClick={() => {
                                p4.selectChange(change.id);
                                const shelve: (id: string, force: boolean) => Promise<void> = p4.shelveSelected;
                                if (change.shelved) setOverwrite({ ids: [change.id], connection: p4.connection, run: () => void shelve(change.id, true) });
                                else void shelve(change.id, false);
                              }}
                            >
                              <ArchiveIcon />{t("p4.shelve")}</ContextMenuItem>
                            <ContextMenuItem disabled={p4.busy || !change.shelved} onSelect={() => openChangeDialog(change, "submitShelf")}>
                              <SendIcon />{t("p4.submitShelf")}
                            </ContextMenuItem>
                            <ContextMenuItem disabled={p4.busy || !change.shelved} onSelect={() => { p4.selectChange(change.id); setDeletingShelf(true); }}>
                              <Trash2Icon />{t("p4.deleteShelf")}
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                            <ContextMenuItem disabled={p4.busy || changeOpened.length === 0} onSelect={() => void p4.revertUnchanged({changeId: change.id})}>
                              <UndoDotIcon />{t("p4.revertUnchanged")}
                            </ContextMenuItem>
                            <ContextMenuItem
                              variant="destructive"
                              disabled={p4.busy || changeOpened.length === 0}
                              onClick={() => setRevertRequest({
                                changeId: change.id,
                                paths: changeOpened.map((file) => file.depotPath),
                                wipe: [],
                              })}
                            >
                              <Undo2Icon />{t("p4.revert")}
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                            <ContextMenuItem disabled={p4.busy} onClick={() => openChangeDialog(change, "edit")}>
                              <PencilIcon />{t("p4.editChangelist")}
                            </ContextMenuItem>

                            {change.id !== "default" ? (
                              <ContextMenuItem onSelect={async () => {
                                try {
                                  await navigator.clipboard.writeText(change.id);
                                  toast.success(t("p4.copiedChangelist"));
                                } catch {
                                  toast.error(t("p4.couldNotCopy"));
                                }
                              }}>
                                <CopyIcon />{t("p4.copyChangelist")}
                              </ContextMenuItem>
                            ) : null}
                            {change.id !== "default" ? (
                              <ContextMenuItem variant="destructive" disabled={p4.busy} onClick={() => { setDeletingChange(change.id); setDeleteFailed(false); }}>
                                <Trash2Icon />{t("p4.deleteChange.action")}
                              </ContextMenuItem>
                            ) : null}
                          </ContextMenuContent>
                        </ContextMenu>
                        {open ? (
                          <>
                            <div
                              className={cn(dropTarget === `open:${change.id}` && "rounded-md bg-accent/60")}
                              data-drop="open"
                              data-change={change.id}
                            >
                              {change.stream ? <button type="button" className="flex w-full items-center gap-2 rounded-md py-1.5 pl-9 pr-2 text-left text-xs hover:bg-muted/70" onClick={() => {p4.selectChange(change.id); setStreamWorkOpen(true);}}>
                                <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                                <span className="min-w-0 flex-1 truncate">{t("p4.streamWork.title")}</span>
                                <P4StreamName path={change.stream.path} />
                              </button> : null}
                              <PendingFiles
                                changeId={change.id}
                                files={changeOpened}
                                viewport={fileViewport}
                                picked={picked}
                                selectedPath={selectedPath}
                                selectedShelved={p4.selectedShelved}
                                className="pl-7"
                                onSelect={(event, path) => pickFile(event, { change: change.id, path, shelved: false })}
                                onPointerDown={beginPointer}
                                onContextMenu={selectMenuFile}
                                menu={openedMenu}
                              />
                            </div>
                            {showShelf ? (
                              <div
                                className={cn(
                                  dropTarget === `shelf:${change.id}` && "rounded-md bg-accent ring-1 ring-foreground/25 ring-inset",
                                )}
                                data-drop="shelf"
                                data-change={change.id}
                              >
                                <PendingShelfGroup
                                  id={change.id} exists={change.shelved} shelf={shelf} busy={p4.busy}
                                  open={shelvedOpen.has(change.id)} load={loadPendingShelf}
                                  onToggle={() => { if (!didDrag.current) toggleShelved(change.id); }}
                                  onUnshelve={() => openRestore(change.id)}
                                  onDelete={() => { p4.selectChange(change.id); setDeletingShelf(true); }}
                                  onDeleteStream={shelf?.status === "ready" && shelf.detail.shelvedStream && shelf.detail.shelvedStream.path === p4.connection?.stream
                                    ? () => setRemoveStream(change.id) : undefined}
                                  onStream={path => setStreamDiff({kind: "shelf", path, change: change.id})}
                                >
                                  <PendingFiles
                                    changeId={change.id} files={shelf?.status === "ready" ? shelf.detail.files : []}
                                    viewport={fileViewport}
                                    picked={picked} selectedPath={selectedPath} selectedShelved={p4.selectedShelved}
                                    className="pl-12" onPointerDown={beginPointer}
                                    onSelect={(event, path) => pickFile(event, { change: change.id, path, shelved: true })}
                                    onContextMenu={selectMenuFile}
                                    menu={(_, file) => <ContextMenuContent><FileItems path={file.path} source={{ kind: "shelf", path: file.path, changeId: file.change }} onHistory={rememberPending} /><ContextMenuItem disabled={p4.busy} onSelect={() => {
                                      const paths = picked.has(rowKey(file)) ? rowsInOrder().filter(row => row.shelved && row.change === change.id && picked.has(rowKey(row))).map(row => row.path) : [file.path];
                                      openRestore(change.id, paths);
                                    }}><ArchiveRestoreIcon />{t("p4.unshelve")}</ContextMenuItem></ContextMenuContent>}
                                  />
                                </PendingShelfGroup>
                              </div>
                            ) : null}
                          </>
                        ) : null}
                      </div>
                    );
                  })}
                </section>
              ))}
              </div>
            </div>
          </div>
        </ResizablePanel>
        <ResizableHandle hidden={diffHidden} />
        <ResizablePanel id="p4-diff" hidden={diffHidden} defaultSize="58%" minSize="30%">
          {needsShelf && selectedShelf?.status === "error" ? (
            <ShelfReadError message={selectedShelf.message} retry={() => void loadPendingShelf(p4.selectedChange, true)} />
          ) : (
            <P4Diff
              onPrevFile={reviewFile(reviewFiles[reviewIndex - 1])}
              onNextFile={reviewFile(reviewFiles[reviewIndex + 1])}
              fileSource={p4.selectedFile ? p4.selectedShelved ? {kind:"shelf",path:p4.selectedFile,changeId:p4.selectedChange} : {kind:"opened",path:p4.selectedFile} : undefined}
              diff={p4.diff}
              loading={p4.diffLoading || Boolean(needsShelf && selectedShelf?.status !== "ready")}
              empty={p4.selectedFile ? t("p4.noDifferencesInThisFile") : t("p4.selectAFileToSeeItsDiff")}
            />
          )}
        </ResizablePanel>
      </ResizablePanelGroup>
      {restoring && <PendingRestoreShelfDialog key={restoring.id} id={restoring.id} cached={restoring.detail}
        initialTarget="default" initialFiles={restoring.files} onClose={() => setRestore(null)} />}
      {resolvingPath ? <P4Resolve key={resolvingPath} path={resolvingPath} onClose={closeResolution} /> : null}
      {removeStream && <P4StreamWorkDialog removeShelf={removeStream} onClose={() => setRemoveStream(null)} />}
      {overwrite && overwrite.connection === p4.connection && <Dialog open onOpenChange={open => !open && setOverwrite(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("p4.shelve")}</DialogTitle>
            <DialogDescription>{t("p4.overwriteShelfWarning", { ids: overwrite.ids.join(", ") })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOverwrite(null)}>{t("common.cancel")}</Button>
            <Button variant="destructive" disabled={p4.busy} onClick={() => {
              setOverwrite(null);
              overwrite.run();
            }}>{t("p4.shelve")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
      {streamWorkOpen ? <P4StreamWorkDialog onClose={() => setStreamWorkOpen(false)} /> : null}
      {review?.connectionKey === connectionKey && p4.connection && (
        <PresubmitReviewDialog connection={p4.connection} change={review.change} onClose={() => setReview(null)} />
      )}
      {streamDiff ? <P4StreamDiffDialog target={streamDiff} onClose={() => setStreamDiff(null)} /> : null}

      {changeDialog && changeDialog.connection && JSON.stringify(changeDialog.connection) === connectionKey ? (
        <P4ChangeDialog
          key={`${changeDialog.mode}:${changeDialog.id}`}
          request={changeDialog}
          openedCount={dialogChange?.files.filter((file) => !file.shelved).length ?? 0}
          openedStream={Boolean(dialogChange?.stream)}
          shelved={Boolean(dialogChange?.shelved)}
          conflict={dialogChange?.files.some(file => file.status === "conflict")}
          onManageShelf={() => {p4.selectChange(changeDialog.id); setChangeDialog(null); setDeletingShelf(true);}}
          available={!!dialogChange}
          busy={p4.busy}
          onConfirm={(description, jobs) => changeDialog.mode === "submit"
            ? p4.submitChange(changeDialog.id, description, jobs)
            : changeDialog.mode === "submitShelf" ? p4.submitShelf(changeDialog.id, description, jobs)
            : p4.saveChange(changeDialog.id, description, jobs)}
          onClose={() => setChangeDialog(null)}
        />
      ) : null}
      <NewChangeDialog
        open={creating}
        busy={p4.busy}
        onOpenChange={setCreating}
        onCreate={p4.createChange}
      />
      <Dialog open={deletingChange !== null} onOpenChange={(open) => !open && !p4.busy && setDeletingChange(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("p4.deleteChange.title", { id: deletingChange })}</DialogTitle>
            <DialogDescription>{t("p4.deleteChange.description")}</DialogDescription>
          </DialogHeader>
          {deleteFailed ? <p role="alert" className="text-sm text-destructive">{t("p4.deleteChange.failed")}</p> : null}
          <DialogFooter>
            <Button variant="outline" disabled={p4.busy} onClick={() => setDeletingChange(null)}>{t("common.cancel")}</Button>
            <Button variant="destructive" disabled={p4.busy || !canDeleteChange} onClick={async () => {
              if (!deletingChange || p4.busy || !canDeleteChange) return;
              setDeleteFailed(false);
              if (await p4.deleteChange(deletingChange)) setDeletingChange(null);
              else setDeleteFailed(true);
            }}>{p4.busy ? <Loader2Icon className="animate-spin" /> : null}{t("p4.deleteChange.action")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <RevertDialog
        key={revertRequest ? JSON.stringify(revertRequest) : "closed"}
        request={revertRequest}
        busy={p4.busy}
        onOpenChange={(open) => !open && setRevertRequest(null)}
        onConfirm={async () => {
          const request = revertRequest;
          if (!request) return false;
          const reverted = await p4.revertPaths(request.paths, request.wipe);
          if (reverted) {
            setRevertRequest(null);
            setPicked(new Set());
          }
          return reverted;
        }}
      />
      <DeleteShelfDialog
        open={deletingShelf}
        changeId={p4.selectedChange}
        onOpenChange={setDeletingShelf}
        onConfirm={() => {
          setDeletingShelf(false);
          void p4.deleteSelectedShelf();
        }}
      />
    </>
  );
}

type RevertRequest = { paths: string[]; wipe: string[]; changeId?: string };

function zoneAt(x: number, y: number) {
  const hit = document.elementFromPoint(x, y);
  const zone = hit instanceof Element ? hit.closest("[data-drop]") : null;
  if (!(zone instanceof HTMLElement)) return null;
  const kind = zone.dataset.drop;
  const change = zone.dataset.change;
  if ((kind !== "open" && kind !== "shelf") || !change) return null;
  return { change, shelf: kind === "shelf" };
}

function highlightAt(x: number, y: number, files: PendingDragFile[] | null) {
  const target = zoneAt(x, y);
  if (!target || !acceptsDrop(files, target.change, target.shelf)) return null;
  return `${target.shelf ? "shelf" : "open"}:${target.change}`;
}

function acceptsDrop(files: PendingDragFile[] | null, targetChange: string, shelf: boolean) {
  if (!files || files.length === 0) return false;
  const shelved = files[0].shelved;
  if (files.some((file) => file.shelved !== shelved)) return false;
  if (shelf && targetChange === "default") return false;
  if (shelf && shelved && files.every((file) => file.change === targetChange)) return false;
  if (!shelf && !shelved && files.every((file) => file.change === targetChange)) return false;
  return true;
}

export function collapseSelection(id: string, picked: Set<string>, anchor: string | null) {
  const belongs = (key: string) => key.startsWith(id + "\n");
  return {
    picked: new Set([...picked].filter(key => !belongs(key))),
    anchor: anchor && belongs(anchor) ? null : anchor,
  };
}

export function existingShelves(changes: Pick<P4Changelist, "id" | "shelved">[], files: { change: string }[]) {
  const selected = new Set(files.map(file => file.change));
  return changes.filter(change => change.shelved && change.id !== "default" && selected.has(change.id)).map(change => change.id);
}

function NewChangeDialog({
  open,
  busy,
  onOpenChange,
  onCreate,
}: {
  open: boolean;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onCreate: (description: string) => Promise<boolean>;
}) {
  useTranslation();
  const [description, setDescription] = useState("");
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (!next) setDescription("");
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("p4.newChangelist")}</DialogTitle>
          <DialogDescription>{t("p4.createsAnEmptyNumberedChangelistOnThisClient")}</DialogDescription>
        </DialogHeader>
        <Textarea
          value={description}
          disabled={busy}
          autoFocus
          placeholder={t("p4.description")}
          onChange={(event) => setDescription(event.target.value)}
        />
        <DialogFooter>
          <Button type="button" variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>{t("p4.cancel")}</Button>
          <Button
            type="button"
            disabled={busy || !description.trim()}
            onClick={async () => {
              if (!await onCreate(description.trim())) return;
              setDescription("");
              onOpenChange(false);
            }}
          >
            {busy ? <Loader2Icon className="animate-spin" /> : null}
            {busy ? t("p4.creating") : t("p4.create")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeleteShelfDialog({
  open,
  changeId,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  changeId: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
}) {
  useTranslation();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("p4.deleteShelfTitle", { id: changeId })}</DialogTitle>
          <DialogDescription>{t("p4.thisRemovesTheShelvedFilesForThisChangelistFromTheServerOpenedFilesStayInTheWorkspace")}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("p4.cancel")}</Button>
          <Button type="button" variant="destructive" onClick={onConfirm}>{t("p4.delete")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RevertDialog({
  request,
  busy,
  onOpenChange,
  onConfirm,
}: {
  request: RevertRequest | null;
  busy: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<boolean>;
}) {
  useTranslation();
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  const running = useRef(false);
  const restored = request?.paths.length ?? 0;
  const wiped = request?.wipe.length ?? 0;
  const count = restored + wiped;
  return (
    <Dialog open={request !== null} onOpenChange={(open) => !running.current && onOpenChange(open)}>
      <DialogContent className="sm:max-w-md" showCloseButton={!working}>
        <DialogHeader>
          <DialogTitle>{request?.changeId
            ? t("p4.changeDialog.revertTitle", { id: request.changeId === "default" ? t("p4.defaultChange") : request.changeId })
            : t("p4.revertTitle", { count })}</DialogTitle>
          <DialogDescription>
            {request?.changeId
              ? t("p4.changeDialog.revertDescription", { count })
              : wiped === 0
              ? t("p4.thisDiscardsTheOpenedChangesAndRestoresTheHaveRevisionAShelfOnTheServerIsLeftInPlace")
              : restored === 0
                ? t("p4.thisRemovesTheAddedFilesFromTheChangelistAndDeletesThemFromDisk")
                : t("p4.addedFilesAreDeletedFromDiskOtherOpenedFilesGoBackToTheRevisionYouHave")}
          </DialogDescription>
        </DialogHeader>
        {failed ? <p role="alert" className="text-sm text-destructive">{t("p4.changeDialog.revertFailed")}</p> : null}
        <DialogFooter>
          <Button type="button" variant="outline" disabled={working} onClick={() => onOpenChange(false)}>{t("p4.cancel")}</Button>
          <Button type="button" variant="destructive" disabled={busy || working || count === 0} onClick={async () => {
            if (busy || running.current || count === 0) return;
            running.current = true;
            setWorking(true);
            setFailed(false);
            try {
              if (!await onConfirm()) setFailed(true);
            } finally {
              running.current = false;
              setWorking(false);
            }
          }}>{working ? <Loader2Icon className="animate-spin" /> : null}{t(working ? "p4.reverting" : "p4.revert")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
