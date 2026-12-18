import { usePanelGroupLayout } from "@/state/use-panel-group-layout";
import { onWorkspaceAction } from "@/lib/p4-navigation";
import { CopyItem, FileItems } from "./p4-menu-items";
import { useHistoryCache, usePendingDraft } from "./p4-tree-cache";
import { pendingGroups } from "@/lib/change-groups";
import { PendingRestoreShelfDialog } from "./p4-restore-shelf-dialog";
import { P4StreamName } from "./p4-path-labels";
import { P4StreamWorkDialog, P4StreamDiffDialog } from "@/components/p4/p4-stream-work";
import { PendingShelfGroup, ShelfReadError } from "@/components/p4/p4-pending-shelf";
import type { P4StreamDiffRequest } from "@/types/p4-stream-specs";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { ExpandIcon, LockIcon, LockOpenIcon, HistoryIcon, GitBranchIcon, ArchiveIcon, ArchiveRestoreIcon, ChevronDownIcon, CopyIcon, GitMergeIcon, Loader2Icon, PencilIcon, PlusIcon, SendIcon, Trash2Icon, Undo2Icon, UndoDotIcon } from "lucide-react";
import { toast } from "sonner";
import { ChangeBadge } from "@/components/p4/change-badge";
import { ChangeContents } from "./p4-change-contents";
import { P4ChangeDialog, type ChangeDialogRequest } from "@/components/p4/p4-change-dialog";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { PendingFiles, openedSelection, rowKey, type PendingFile, type PendingDragFile } from "@/components/p4/p4-pending-files";
import { P4Diff } from "@/components/p4/p4-diff";
import { P4DiffStack, type DiffEntry } from "./p4-diff-stack";
import { useDiffShortcut } from "./use-diff-shortcut";
import { PreviewToggle } from "./p4-preview-controls";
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
import { useShelfReview } from "./use-shelf-review";
import { pendingChangeDescription } from "@/state/p4-session";
import type { P4Changelist } from "@/types/p4";
import { t, useTranslation } from "@/i18n";

function pendingSource({ change, path, shelved }: PendingDragFile): DiffEntry["source"] {
  return shelved ? { kind: "shelf", path, changeId: change } : { kind: "opened", path };
}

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
  const [editor, setEditor] = usePendingDraft(p4.connection);
  const [preview, setPreview] = useState<"edit" | "diff">("edit");
  const editing = editor && editor.request.connection === p4.connection ? editor : undefined;
  const editChange = editing && p4.pending.find(change => change.id === editing.request.id);
  const [saved] = useState(() => p4.connection ? cache?.get(p4.connection) : undefined);
  const [grouped, setGrouped] = useState(saved?.grouped ?? false);
  const [filter, setFilter] = useState(saved?.filter ?? "");
  const groups = pendingGroups(p4.pending, filter, grouped, id => {
    const shelf = p4.pendingShelves[id];
    return shelf?.status === "ready" ? shelf.detail.files : [];
  });
  const [removeStream, setRemoveStream] = useState<string | null>(null);
  const [shelving, setShelving] = useState<{ change: P4Changelist; connection: typeof p4.connection } | null>(null);
  const shelfTarget = shelving && shelving.connection === p4.connection
    ? shelving.change : undefined;
  const [overwrite, setOverwrite] = useState<{ ids: string[]; files: { change: string; path: string }[]; connection: typeof p4.connection } | null>(null);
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
  const restoring = restore?.connection === connectionKey ? restore : null;
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; connection: string }>();
  const [expandedDraft, setExpandedDraft] = useState<ChangeDialogRequest>();
  const [resolving, setResolving] = useState<{ change: string; path: string } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const navigation = JSON.stringify([connectionKey, p4.selectedChange, p4.selectedFile, p4.selectedShelved]);
  const [stack, setStack] = useState<{ navigation: string; picked: Set<string>; files: DiffEntry[] }>();
  if (stack && (jump || stack.navigation !== navigation || stack.picked !== picked || preview === "edit")) {
    setStack(undefined);
  }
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

  const dialogShelf = dialogChange ? p4.pendingShelves[dialogChange.id] : undefined;
  const selected = groups.flatMap(group => group.changes).find(change => change.id === p4.selectedChange);
  const selectedShelf = p4.pendingShelves[p4.selectedChange];
  const needsShelf = selected?.shelved && (!p4.selectedFile || p4.selectedShelved);
  const { loadPendingShelf, pendingShelves } = p4;
  const submitReview = useShelfReview(changeDialog, changeDialog?.mode === "submitShelf" && dialogChange?.shelved ? [dialogChange.id] : [], pendingShelves, loadPendingShelf);
  const shelfFingerprint = changeDialog && submitReview.ready ? submitReview.fingerprints.get(changeDialog.id) : undefined;
  const replacing = useShelfReview(shelving, shelfTarget?.shelved ? [shelfTarget.id] : [], pendingShelves, loadPendingShelf);
  const batch = useShelfReview(overwrite, overwrite && overwrite.connection === p4.connection ? overwrite.ids : [], pendingShelves, loadPendingShelf);
  const deleting = useShelfReview(deleteTarget, deleteTarget?.connection === connectionKey ? [deleteTarget.id] : [], pendingShelves, loadPendingShelf);
  const deleteFingerprint = deleteTarget && deleting.ready ? deleting.fingerprints.get(deleteTarget.id) : undefined;
  useEffect(() => {
    if (selected && needsShelf && !selectedShelf) void loadPendingShelf(selected.id);
  }, [loadPendingShelf, needsShelf, selected, selectedShelf]);

  function openRestore(id: string, files?: string[]) {
    const shelf = p4.pendingShelves[id];
    setRestore({id, files, detail: shelf?.status === "ready" ? shelf.detail : undefined, connection: connectionKey});
  }

  function openChangeDialog(change: P4Changelist, mode: ChangeDialogRequest["mode"]) {
    if (editing && (mode === "edit" || editing.request.id === change.id)) {
      setDiffHidden(false);
      setPreview("edit");
      if (mode === "submit") setExpandedDraft(editing.request);
      if (mode === "submitShelf" || editing.request.id !== change.id) toast.info(t("p4.finishEditing"));
      return;
    }
    const request = {
      id: change.id,
      connection: p4.connection,
      savedDescription: change.description,
      description: pendingChangeDescription(p4, change.id),
      mode,
    };
    if (mode !== "edit") return setChangeDialog(request);
    setEditor({ request });
    setDiffHidden(false);
    setPreview("edit");
  }

  useEffect(() => onWorkspaceAction("submit", () => {
    if (!p4.busy && selected && (selected.files.length || selected.stream)) {
      if (editing?.request.id === selected.id) {
        setDiffHidden(false);
        setPreview("edit");
        setExpandedDraft(editing.request);
      } else setChangeDialog({ id: selected.id, connection: p4.connection, savedDescription: selected.description, description: pendingChangeDescription(p4, selected.id), mode: "submit" });
    }
  }), [p4, selected, editing]);

  function closeResolution() {
    setResolving(null);
    if (p4.resolveRequest) p4.dismissResolveRequest(p4.resolveRequest.id);
  }

  function changeFilter(value: string) {
    setFilter(value);
    setPicked(new Set());
    anchor.current = null;
  }

  if (jump && (filter || picked.size)) {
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
    setStack(undefined);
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
    setPicked(new Set());
    anchor.current = null;
    if (p4.resolveRequest) p4.dismissResolveRequest(p4.resolveRequest.id);
    setExpanded((current) => new Set(current ?? openChanges).add(id));
    if (id !== p4.selectedChange) setResolving(null);
    p4.selectChange(id);
  }

  function chooseFile(id: string, path: string, shelved: boolean) {
    setStack(undefined);
    if (p4.resolveRequest) p4.dismissResolveRequest(p4.resolveRequest.id);
    if (id !== p4.selectedChange) {
      setResolving(null);
    } else if (!shelved) {
      setResolving((current) => (current?.path === path ? current : null));
    }
    setPreview("diff");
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

  const rows = rowsInOrder();
  const reviewFiles = rows.filter(row => row.change === p4.selectedChange);
  const reviewIndex = reviewFiles.findIndex(row => row.path === p4.selectedFile && row.shelved === p4.selectedShelved);
  const previous = reviewFiles[reviewIndex - 1];
  const next = reviewIndex >= 0 ? reviewFiles[reviewIndex + 1] : undefined;

  function openDiff(file: PendingDragFile) {
    if (didDrag.current) return;
    const key = rowKey(file);
    anchor.current = key;
    setPicked(new Set([key]));
    setDiffHidden(false);
    chooseFile(file.change, file.path, file.shelved);
  }

  const diffShortcut = useDiffShortcut(() => {
    if (!picked.size) {
      if (reviewIndex >= 0) openDiff(reviewFiles[reviewIndex]);
      return;
    }
    const files = rows.filter(row => picked.has(rowKey(row)));
    if (!files.length) return;
    if (files.length === 1) return openDiff(files[0]);
    setDiffHidden(false);
    setPreview("diff");
    setStack({
      navigation,
      picked,
      files: files.map(file => ({
        source: pendingSource(file),
        label: file.shelved ? t("p4.pendingDiff.shelf", { path: file.path, change: file.change }) : file.path,
      })),
    });
  });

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
              if (ids.length) setOverwrite({ ids, connection: p4.connection, files: targets });
              else void shelveOpened(targets);
            }}
          >
            <ArchiveIcon />{t("p4.shelve")}</ContextMenuItem>
        ) : null}
      </ContextMenuContent>
    );
  }

  async function shelveOpened(files: { change: string; path: string }[], fingerprints?: ReadonlyMap<string, string>) {
    const ok = await p4.shelveFiles(files, fingerprints);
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
      <ResizablePanelGroup {...panels} {...diffShortcut} disabled={diffHidden} orientation="horizontal" className="min-h-0 min-w-0 flex-1">
        <ResizablePanel id="p4-pending-tree" defaultSize="42%" minSize="265px" maxSize="68%">
          <div className="absolute inset-0 flex min-h-0 flex-col">
            <div className="flex min-h-10 shrink-0 flex-wrap items-center justify-between border-b px-2 py-1">
              <span className="text-sm font-medium">{t("p4.pending")}</span>
              <Button size="xs" variant="ghost" disabled={!selected || !p4.connection || p4.busy} onClick={() => selected && openChangeDialog(selected, "edit")}>{t("p4.review.action")}</Button>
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
                    const changeOpened = change.files.filter(file => !file.shelved);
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
                                active && "p4-selected-row font-medium",
                                active && selectedPath && "p4-selected-parent",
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
                                aria-current={active ? "true" : undefined}
                                aria-keyshortcuts="F2"
                                title={t("p4.editChangelist")}
                                onDoubleClick={() => {
                                  if (!p4.busy && !didDrag.current) openChangeDialog(change, "edit");
                                }}
                                onKeyDown={event => {
                                  if (event.key === "F2" && !p4.busy && !event.defaultPrevented && !event.repeat &&
                                      !event.nativeEvent.isComposing && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
                                    event.preventDefault();
                                    openChangeDialog(change, "edit");
                                  }
                                }}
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
                              onSelect={() => openChangeDialog(change, "submit")}
                            >
                              <SendIcon />{t("p4.submitChangelist")}
                            </ContextMenuItem>
                            <ContextMenuItem disabled={!p4.connection || p4.busy} onSelect={() => openChangeDialog(change, "edit")}>
                              {t("p4.review.action")}
                            </ContextMenuItem>
                            <ContextMenuSeparator />
                            <ContextMenuItem
                              disabled={p4.busy || change.id === "default" || changeOpened.length === 0 && !change.stream}
                              onClick={() => {
                                p4.selectChange(change.id);
                                setShelving({ change, connection: p4.connection });
                              }}
                            >
                              <ArchiveIcon />{t("p4.shelve")}</ContextMenuItem>
                            <ContextMenuItem disabled={p4.busy || !change.shelved} onSelect={() => { p4.selectChange(change.id); setDeleteTarget({ id: change.id, connection: connectionKey }); }}>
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
                                onDiff={openDiff}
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
                                  onSubmit={!changeOpened.length && !change.stream ? () => openChangeDialog(change, "submitShelf") : undefined}
                                  onUnshelve={() => openRestore(change.id)}
                                  onDelete={() => { p4.selectChange(change.id); setDeleteTarget({ id: change.id, connection: connectionKey }); }}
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
                                    onDiff={openDiff}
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
          <div className="absolute inset-0 flex min-w-0 flex-col">
            {editing && <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b px-2 py-1.5">
              <SegmentedControl label={t("p4.pending")} value={preview} onChange={setPreview} options={[
                { value: "diff", label: t("p4.diff") },
                { value: "edit", label: t("p4.editChangelist") + " " + (editing.request.id === "default" ? t("p4.defaultChange") : "#" + editing.request.id) },
              ]} />
              <Button className="ml-auto" size="icon-xs" variant="ghost" disabled={p4.busy}
                title={t("p4.changeDialog.expand")} aria-label={t("p4.changeDialog.expand")}
                onClick={() => setExpandedDraft(editing.request)}><ExpandIcon /></Button>
            </div>}
            {editing && <div hidden={preview !== "edit"} className="min-h-0 flex-1">
              <P4ChangeDialog
                request={editing.request}
                change={editChange ?? undefined}
                shelf={editChange ? p4.pendingShelves[editChange.id] : undefined}
                loadShelf={loadPendingShelf}
                key={editing.request.id}
                expanded={expandedDraft === editing.request}
                onCollapse={() => setExpandedDraft(undefined)}
                draft={editing}
                onSubmitFiles={(description, jobs, selection) => p4.submitChange(editing.request.id, description, jobs, selection)}
                onManageShelf={() => {
                  setExpandedDraft(undefined);
                  p4.selectChange(editing.request.id);
                  setDeleteTarget({ id: editing.request.id, connection: connectionKey });
                }}
                onDraft={setEditor}
                openedCount={editChange?.files.filter(file => !file.shelved).length ?? 0}
                openedStream={Boolean(editChange?.stream)}
                shelved={Boolean(editChange?.shelved)}
                conflict={editChange?.files.some(file => file.status === "conflict")}
                available={!!editChange}
                busy={p4.busy}
                onConfirm={(description, jobs) => p4.saveChange(editing.request.id, description, jobs)}
                onClose={() => setEditor(undefined)}
              />
            </div>}
            <div hidden={Boolean(editing && preview === "edit")} className="relative min-h-0 flex-1">
              {stack ? (
                <P4DiffStack files={stack.files} onClose={() => setStack(undefined)} />
              ) : needsShelf && selectedShelf?.status === "error" ? (
                <ShelfReadError message={selectedShelf.message} retry={() => void loadPendingShelf(p4.selectedChange, true)} />
              ) : (
                <P4Diff
                  changeId={p4.selectedChange}
                  onPrevFile={previous ? () => openDiff(previous) : undefined}
                  onNextFile={next ? () => openDiff(next) : undefined}
                  fileSource={p4.selectedFile ? pendingSource({ change: p4.selectedChange, path: p4.selectedFile, shelved: p4.selectedShelved }) : undefined}
                  diff={p4.diff}
                  loading={p4.diffLoading || Boolean(needsShelf && selectedShelf?.status !== "ready")}
                  empty={p4.selectedFile ? t("p4.noDifferencesInThisFile") : t("p4.selectAFileToSeeItsDiff")}
                />
              )}
            </div>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
      {restoring && <PendingRestoreShelfDialog key={restoring.id} id={restoring.id} cached={restoring.detail}
        initialTarget="default" initialFiles={restoring.files} onClose={() => setRestore(null)} />}
      {resolvingPath ? <P4Resolve key={resolvingPath} path={resolvingPath} onClose={closeResolution} /> : null}
      {removeStream && <P4StreamWorkDialog removeShelf={removeStream} onClose={() => setRemoveStream(null)} />}
      {shelfTarget && <Dialog open onOpenChange={open => !open && setShelving(null)}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("p4.shelve")} #{shelfTarget.id}</DialogTitle>
            <DialogDescription className="line-clamp-2">{changeSummary(shelfTarget.description) || t("p4.noDescription")}</DialogDescription>
          </DialogHeader>
          <ChangeContents mode="shelve" change={shelfTarget} shelf={p4.pendingShelves[shelfTarget.id]} loadShelf={loadPendingShelf} />
          {replacing.failed && <p role="alert">{t("p4.shelfReview.changed")}</p>}
          {shelfTarget.shelved && <p className="text-sm text-destructive">{t("p4.overwriteShelfWarning", { ids: shelfTarget.id })}</p>}
          <DialogFooter>
            <Button variant="outline" onClick={() => setShelving(null)}>{t("common.cancel")}</Button>
            <Button variant={shelfTarget.shelved ? "destructive" : "default"}
              disabled={p4.busy || (!shelfTarget.files.length && !shelfTarget.stream) || !replacing.ready}
              onClick={() => {
                setShelving(null);
                void p4.shelveSelected({ ...shelfTarget, shelfFingerprint: replacing.fingerprints.get(shelfTarget.id) });
              }}>{t("p4.shelve")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
      {overwrite && overwrite.connection === p4.connection && <Dialog open onOpenChange={open => !open && setOverwrite(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("p4.shelve")}</DialogTitle>
            <DialogDescription>{t("p4.overwriteShelfWarning", { ids: overwrite.ids.join(", ") })}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOverwrite(null)}>{t("common.cancel")}</Button>
            {batch.failed && <p role="alert">{t("p4.shelfReview.changed")}</p>}
            <Button variant="destructive" disabled={p4.busy || !batch.ready} onClick={() => {
              setOverwrite(null);
              void shelveOpened(overwrite.files, batch.fingerprints);
            }}>{t("p4.shelve")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
      {streamWorkOpen ? <P4StreamWorkDialog onClose={() => setStreamWorkOpen(false)} /> : null}
      {streamDiff ? <P4StreamDiffDialog target={streamDiff} onClose={() => setStreamDiff(null)} /> : null}

      {changeDialog && changeDialog.connection && JSON.stringify(changeDialog.connection) === connectionKey ? (
        <P4ChangeDialog
          key={`${changeDialog.mode}:${changeDialog.id}`}
          request={changeDialog}
          change={dialogChange ?? undefined}
          shelf={submitReview.failed ? { status: "error", message: t("p4.shelfReview.changed") } : dialogShelf}
          loadShelf={loadPendingShelf}
          openedCount={dialogChange?.files.filter((file) => !file.shelved).length ?? 0}
          openedStream={Boolean(dialogChange?.stream)}
          shelved={Boolean(dialogChange?.shelved)}
          conflict={dialogChange?.files.some(file => file.status === "conflict")}
          onManageShelf={() => {
            p4.selectChange(changeDialog.id);
            setDeleteTarget({ id: changeDialog.id, connection: connectionKey });
          }}
          available={!!dialogChange && !submitReview.failed}
          busy={p4.busy}
          onSubmitFiles={changeDialog.mode === "submit"
            ? (description, jobs, selection) => p4.submitChange(changeDialog.id, description, jobs, selection)
            : undefined}
          onConfirm={(description, jobs) => changeDialog.mode === "submitShelf"
            ? shelfFingerprint ? p4.submitShelf(changeDialog.id, description, shelfFingerprint, jobs) : Promise.resolve(false)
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
        open={deleteTarget?.connection === connectionKey && deleteTarget.id === p4.selectedChange}
        changeId={deleteTarget?.id ?? ""}
        disabled={p4.busy || !deleteFingerprint}
        failed={deleting.failed}
        onOpenChange={open => { if (!open) setDeleteTarget(undefined); }}
        onConfirm={() => {
          setDeleteTarget(undefined);
          if (deleteTarget?.connection === connectionKey && deleteFingerprint) void p4.deleteSelectedShelf(deleteTarget.id, deleteFingerprint);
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
  disabled,
  failed,
  changeId,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  disabled: boolean;
  failed: boolean;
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
        {failed && <p role="alert">{t("p4.shelfReview.changed")}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>{t("p4.cancel")}</Button>
          <Button type="button" variant="destructive" disabled={disabled} onClick={onConfirm}>{t("p4.delete")}</Button>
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
