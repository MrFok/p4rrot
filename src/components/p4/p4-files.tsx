import type { P4Changelist } from "@/types/p4";
import { usePanelGroupLayout } from "@/state/use-panel-group-layout";
import { onShowTree, onWorkspaceAction, type JumpTarget } from "@/lib/p4-navigation";
import { useChangelistJump } from "./p4-changelist-jump";
import { CopyItem, FileItems } from "./p4-menu-items";
import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import { ArrowRightLeftIcon, BrushCleaningIcon, DownloadIcon, FilePenIcon, FolderIcon, FolderOpenIcon, FolderSearchIcon, FolderTreeIcon, GitMergeIcon, HistoryIcon, ListChecksIcon, PlusIcon, Trash2Icon, Undo2Icon } from "lucide-react";
import { toast } from "sonner";
import { VirtualFileTree, FileTreeFilter, FileTreeRoot, FilteredFileTree, type FileTreeEntry, type FileTreeSelection } from "@/components/file-tree";
import { P4DiffStack } from "./p4-diff-stack";
import { useDiffShortcut } from "./use-diff-shortcut";
import { fileDecoration } from "@/components/p4/file-status-icon";
import { FileRevisionNumbers } from "@/components/p4/file-revision-numbers";
import { FileStatusTip } from "@/components/p4/file-status-tip";
import { P4GetRevisionDialog, type P4RevisionTarget } from "@/components/p4/p4-get-revision-dialog";
import { P4MoveDialog } from "@/components/p4/p4-move-dialog";
import { P4OperationDialog } from "@/components/p4/p4-operation-dialog";
import type { P4OperationKind } from "@/lib/p4-operation-preview";
import { t, useTranslation } from "@/i18n";
import { P4FileHistory } from "@/components/p4/p4-file-history";
import { P4FileView } from "@/components/p4/p4-file-view";
import { P4DirectoryHistory } from "@/components/p4/p4-directory-history";
import { SegmentedControl } from "@/components/ui/segmented-control";
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { PreviewPath, PreviewToggle } from "./p4-preview-controls";
import { FileTreeSkeleton } from "@/components/skeletons";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { sameRepoPath, normalizeRepoPath, pathsIgnoreCase } from "@/lib/format";
import { notifyP4Error } from "@/lib/p4-output-notice";
import { errorMessage, gitApi, isCancelled } from "@/lib/git";
import { joinRoot, type SearchNode } from "@/lib/file-search";
import { p4Api, relativeToRoot } from "@/lib/p4";
import { p4DisplayText } from "@/lib/p4-display";
import { useWorkspaceSearch } from "./use-workspace-search";
import { Button } from "@/components/ui/button";
import { useFileQuery } from "@/lib/use-file-query";
import { useP4Pick } from "@/state/p4-context";
import { useWorkspaceSelect } from "@/state/workspace-context";
import type { P4Connection, P4DirEntry, P4EntryStatus, P4StatusFlags } from "@/types/p4";

import { useTreeCache, type P4TreeEntry } from "./p4-tree-cache";

function treeSelection(path: string | null, file = true) {
  const anchor = file ? path : null;
  return { path, anchor, files: new Set(anchor ? [anchor] : []) };
}

export function P4Files({ children, onJump }: { children?: ReactNode; onJump?: (target: JumpTarget) => void }) {
  const panels = usePanelGroupLayout("p4Files");
  const [previewHidden, setPreviewHidden] = useState(false);
  const collapsed = !children && previewHidden;
  const { t } = useTranslation();
  const p4 = useP4Pick([
    "setView", "busy", "pending", "connection", "fileAction", "filesEpoch", "listDepot",
    "listDir", "openClean", "openIntegration", "reconcile", "sync",
  ]);
  const [deletion, setDeletion] = useState<{ path: string; connectionKey: string } | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const [operation, setOperation] = useState<{ kind: P4OperationKind; path: string; depot: boolean } | null>(null);
  const root = p4.connection?.root ?? "";
  const workspaceRoot: FileTreeEntry = { path: root, name: root.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || root, dir: true };
  const depotRoot: FileTreeEntry = { path: "//", name: "//", dir: true };
  const { searchText, setQuery, query, inputProps, feedback } = useChangelistJump(onJump);
  const [mode, setMode] = useState<"workspace" | "depot">("workspace");
  const connection = p4.connection;
  const connectionKey = JSON.stringify(connection);
  const searchFiles = useCallback(
    async (needle: string) => {
      if (!connection) return { hits: [], truncated: false, scope: "" };
      try {
        return await p4Api.searchDepot(connection, needle);
      } catch (caught) {
        const message = errorMessage(caught);
        if (message && message !== "Login cancelled" && !isCancelled(caught)) notifyP4Error(message);
        throw caught;
      }
    },
    [connection],
  );
  const depotQuery = useFileQuery(`${connectionKey}:${p4.filesEpoch}`, mode === "depot" ? query : "", searchFiles, 450);
  const workspaceQuery = useWorkspaceSearch(mode === "workspace" ? connection : null, query, p4.filesEpoch);
  const fileQuery = mode === "depot" ? depotQuery : workspaceQuery;
  useEffect(() => {
    const target = JSON.parse(connectionKey) as P4Connection | null;
    if (!target || mode !== "depot" || !query.trim()) return;
    const cancel = () => { void p4Api.cancelDepotSearch(target).catch(() => {}); };
    return cancel;
  }, [connectionKey, mode, query, p4.filesEpoch]);
  const searchNodes = useMemo<SearchNode[]>(() => {
    if (!fileQuery.result) return [];
    return fileQuery.result.hits
      .map((hit) => ({
        relative: mode === "depot" ? hit.path.replace(/^\/+/, "") : relativeToRoot(root, hit.path),
        dir: hit.dir,
        ignored: hit.ignored,
        status: hit.status,
        detail: hit.detail,
        ...pickStatusFlags(hit),
      }))
      .filter((node) => node.relative);
  }, [fileQuery.result, mode, root]);
  const searchPath = useCallback((relative: string) => mode === "depot" ? depotPath(relative) : joinRoot(root, relative), [mode, root]);
  const [seenModes, setSeenModes] = useState(() => new Set<"workspace" | "depot">([mode]));
  if (!seenModes.has(mode)) setSeenModes((current) => new Set(current).add(mode));
  const [revisionTarget, setRevisionTarget] = useState<Extract<P4RevisionTarget, { path: string }> | null>(null);
  const [selection, setSelection] = useState(() => treeSelection(null));
  const { path: selected, files, anchor } = selection;
  const selectedIsFile = files.size > 0;
  const [diffOpen, setDiffOpen] = useState(false);
  const diffFiles = useMemo(() => {
    if (!diffOpen || !selected) return [];
    const paths = selectedIsFile ? files : openedBelow(p4.pending, selected, mode);
    return Array.from(paths, path => ({ source: { kind: "opened" as const, path }, label: path }));
  }, [diffOpen, selected, selectedIsFile, files, mode, p4.pending]);
  function diffFolder(path: string) {
    if (!openedBelow(p4.pending, path, mode).length) {
      toast.info(t("p4.noOpenedBelow"));
      return;
    }
    chooseDirectory(path);
    setPreviewHidden(false);
    setDiffOpen(true);
  }
  const diffRegion = useDiffShortcut(() => {
    if (children || !selected) return;
    if (!selectedIsFile) return diffFolder(selected);
    setPreviewHidden(false);
    setDiffOpen(true);
  });
  const [reveal, setReveal] = useState<TreeReveal | null>(null);
  const [selectionConnection, setSelectionConnection] = useState(connectionKey);
  if (selectionConnection !== connectionKey) {
    setSelectionConnection(connectionKey);
    setSelection(treeSelection(null));
    setDiffOpen(false);
    setReveal(null);
  } else if (children && diffOpen) {
    setDiffOpen(false);
  }
  const [fileView, setFileView] = useState<"file" | "history">("file");
  const revealId = useRef(0);
  useEffect(() => () => { ++revealId.current; }, [connection]);

  useEffect(() => onWorkspaceAction("checkout", () => {
    if (children || p4.busy || !selected || !selectedIsFile) return;
    void p4.fileAction("edit", [selected]);
  }), [children, p4, selected, selectedIsFile]);

  const setView = p4.setView;
  useEffect(() => onShowTree(({ mode, historyPath }) => {
    const id = ++revealId.current;
    setMode(mode);
    setDiffOpen(false);
    setSelection(treeSelection(historyPath ?? null));
    setQuery("");
    setReveal(historyPath ? { id, mode, path: historyPath, dir: false } : null);
    if (historyPath) {
      setPreviewHidden(false);
      setFileView("history");
      setView("workspace");
    }
  }), [setQuery, setView]);

  function cancelReveal() {
    ++revealId.current;
    setReveal(null);
    setDiffOpen(false);
  }

  function select(next: typeof selection) {
    cancelReveal();
    if (children) setView("workspace");
    setSelection(next);
  }

  function choose(path: string) { select(treeSelection(path)); }
  function chooseDirectory(path: string) { select(treeSelection(path, false)); }
  function resolveSelection(path: string) { setSelection(treeSelection(path, !reveal?.dir)); }

  const fileSelection: FileTreeSelection = {
    paths: files,
    onClick(path, event, rows) {
      const toggle = event.ctrlKey || event.metaKey;
      if (event.shiftKey && anchor) {
        const start = rows.findIndex(row => row.entry.path === anchor);
        const end = rows.findIndex(row => row.entry.path === path);
        if (start >= 0 && end >= 0) {
          const range = new Set(toggle ? files : []);
          for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
            if (!rows[i].entry.dir) range.add(rows[i].entry.path);
          }
          select({ path, anchor, files: range });
          return;
        }
      }
      if (!toggle) return choose(path);
      const next = new Set(files);
      let active: string | null = path;
      if (next.delete(path)) active = selected && next.has(selected) ? selected : [...next].at(-1) ?? null;
      else next.add(path);
      select({ path: active, anchor: active, files: next });
    },
    onDoubleClick(path) {
      choose(path);
      setPreviewHidden(false);
      setDiffOpen(true);
    },
  };

  async function revealLocation(entry: FileTreeEntry, target: "workspace" | "depot") {
    if (!connection) return;
    const id = ++revealId.current;
    setReveal(null);
    try {
      const located = await p4Api.locate(connection, entry.path);
      if (id !== revealId.current) return;
      const path = target === "depot" ? located.depot : located.local;
      if (!path) {
        toast.error(t("p4.thatPathIsNotInThisWorkspace"));
        return;
      }
      setQuery("");
      setMode(target);
      setReveal({ id, mode: target, path, dir: entry.dir });
      setSelection(treeSelection(path, !entry.dir));
      setDiffOpen(false);
      if (children && !entry.dir) setView("workspace");
    } catch (caught) {
      if (id !== revealId.current) return;
      const message = errorMessage(caught);
      if (message && message !== "Login cancelled") notifyP4Error(message);
    }
  }

  async function showInExplorer(entry: FileTreeEntry) {
    if (!connection) return;
    try {
      const local = entry.path.startsWith("//") ? (await p4Api.locate(connection, entry.path)).local : entry.path;
      if (!local) {
        toast.error(t("p4.thatPathIsNotInThisWorkspace"));
        return;
      }
      if (entry.dir) await gitApi.openInFileManager(local);
      else await gitApi.revealInFileManager(local);
    } catch (caught) {
      const message = errorMessage(caught);
      if (message && message !== "Login cancelled") notifyP4Error(message);
    }
  }

  function fileMenu(entry: FileTreeEntry) {
    const folderDiff = entry.dir && <ContextMenuItem onSelect={() => diffFolder(entry.path)}>
      <ArrowRightLeftIcon />{t("p4.diffOpenedBelow")}
    </ContextMenuItem>;
    if (entry.path === "//") return <ContextMenuContent>
      {folderDiff}
      <ContextMenuItem onSelect={() => chooseDirectory(entry.path)}><HistoryIcon />{t("git-files.history")}</ContextMenuItem>
    </ContextMenuContent>;
    const path = p4TreeTarget(entry.path, entry.dir);
    return (
      <ContextMenuContent className="min-w-60">
        {entry.dir ? <>
          {folderDiff}
          <ContextMenuItem onSelect={() => chooseDirectory(entry.path)}><HistoryIcon />{t("git-files.history")}</ContextMenuItem>
          <CopyItem value={entry.path} label={t("p4.copyFilePath")} />
        </> : <FileItems path={entry.path} source={mode === "workspace" ? { kind: "opened", path: entry.path } : undefined} />}
        <ContextMenuSeparator />
        <ContextMenuItem disabled={p4.busy} onClick={() => void p4.sync([path])}>
          <DownloadIcon />{t("p4.getLatest")}</ContextMenuItem>
        <ContextMenuItem disabled={p4.busy} onSelect={() => setRevisionTarget({ path: entry.path, recursive: entry.dir })}>
          <HistoryIcon />{t("p4.getRevision")}</ContextMenuItem>
        {entry.dir ? <ContextMenuItem disabled={p4.busy} onClick={() => p4.openIntegration(mode === "depot" ? {source:path} : {target:`//${connection?.client}/${relativeToRoot(root,entry.path).replace(/\/+$/, "")}${relativeToRoot(root,entry.path) ? "/" : ""}...`})}><GitMergeIcon />{t("p4.integration.title")}</ContextMenuItem> : null}
        {entry.dir && mode === "workspace" ? <>
          <ContextMenuItem disabled={p4.busy} onClick={() => void p4.reconcile(entry.path)}><ListChecksIcon />{t("p4.reconcileReview.menu")}</ContextMenuItem>
          <ContextMenuItem disabled={p4.busy} onClick={() => p4.openClean(entry.path)}><BrushCleaningIcon />{t("p4.clean.menu")}</ContextMenuItem>
        </> : null}
        {!entry.dir ? <>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={p4.busy} onClick={() => setOperation({ kind: "integrate", path: entry.path, depot: mode === "depot" })}>
            <GitMergeIcon />{t(mode === "workspace" ? "p4-operations.integrate.intoMenu" : "p4-operations.integrate.title")}
          </ContextMenuItem>
          {mode === "workspace" ? <ContextMenuItem disabled={p4.busy} onClick={() => setOperation({ kind: "undo", path: entry.path, depot: false })}>
            <Undo2Icon />{t("p4-operations.undo.title")}
          </ContextMenuItem> : null}
        </> : null}
        <ContextMenuSeparator />
        <ContextMenuItem disabled={p4.busy} onClick={() => void p4.fileAction("edit", [path])}>
          <FilePenIcon />{t("p4.checkOut")}</ContextMenuItem>
        <ContextMenuItem disabled={p4.busy} onClick={() => void p4.fileAction("add", [path])}>
          <PlusIcon />{t("p4.markForAdd")}</ContextMenuItem>
        {mode === "workspace" && !entry.dir ? (
          <ContextMenuItem disabled={p4.busy} onClick={() => setMoving(entry.path)}>
            <ArrowRightLeftIcon />{t("p4.move.title")}
          </ContextMenuItem>
        ) : null}
        <ContextMenuItem disabled={p4.busy || (entry.dir && sameRepoPath(root, entry.path))} onClick={() => {
          if (entry.dir) setDeletion({ path, connectionKey });
          else void p4.fileAction("delete", [path]);
        }}>
          <Trash2Icon />{t("p4.markForDelete")}</ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuSub>
          <ContextMenuSubTrigger>
            <FolderSearchIcon />{t("p4.showIn")}</ContextMenuSubTrigger>
          <ContextMenuSubContent className="min-w-40">
            {mode === "workspace" ? (
              <ContextMenuItem onClick={() => void revealLocation(entry, "depot")}>
                <FolderTreeIcon />{t("p4.depot")}</ContextMenuItem>
            ) : (
              <ContextMenuItem onClick={() => void revealLocation(entry, "workspace")}>
                <FolderIcon />{t("p4.workspace")}</ContextMenuItem>
            )}
            <ContextMenuItem onClick={() => void showInExplorer(entry)}>
              <FolderOpenIcon />{t("p4.fileExplorer")}</ContextMenuItem>
          </ContextMenuSubContent>
        </ContextMenuSub>
      </ContextMenuContent>
    );
  }

  return (
    <>
      {deletion?.connectionKey === connectionKey && <Dialog open onOpenChange={open => !open && setDeletion(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("p4.markForDelete")}</DialogTitle>
            <DialogDescription>{t("p4.deleteFolderWarning")}</DialogDescription>
          </DialogHeader>
          <code className="break-all">{deletion.path}</code>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeletion(null)}>{t("common.cancel")}</Button>
            <Button variant="destructive" disabled={p4.busy} onClick={() => {
              setDeletion(null);
              void p4.fileAction("delete", [deletion.path]);
            }}>{t("p4.markForDelete")}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>}
      {moving ? <P4MoveDialog key={`${connectionKey}:${moving}`} source={moving} onClose={() => setMoving(null)} onMoved={(destination) => {
        const path = joinRoot(root, pathsIgnoreCase() ? destination.replace(/\\/g, "/") : destination);
        setQuery("");
        setSelection(treeSelection(path));
        setDiffOpen(false);
        setReveal({ id: ++revealId.current, mode: "workspace", path, dir: false });
      }} /> : null}
      {operation ? <P4OperationDialog key={`${connectionKey}:${operation.kind}:${operation.path}`} operation={operation.kind} path={operation.path} depot={operation.depot} onClose={() => setOperation(null)} /> : null}
      <ResizablePanelGroup {...panels} {...(!children && diffRegion)} disabled={collapsed} orientation="horizontal" className="min-h-0 min-w-0 flex-1">
      <ResizablePanel id="p4-tree" defaultSize="23%" minSize="185px" maxSize="38%">
        <div {...(children ? diffRegion : {})} className="absolute inset-0 flex min-h-0 flex-col">
          <FileTreeFilter
            title={mode === "depot" ? t("p4.depot") : t("p4.workspace")}
            query={searchText}
            inputProps={inputProps}
            onQuery={value => { cancelReveal(); setSelection(treeSelection(null)); setQuery(value); }}
            placeholder={mode === "depot" ? t("p4.nameOrDepotname") : t("p4.filterFiles")}
            leading={<>
              <TreeMode mode={mode} onMode={value => { cancelReveal(); setSelection(treeSelection(null)); setMode(value); }} />
              {!children && <PreviewToggle panel="p4-file-main" hidden={collapsed} onToggle={() => setPreviewHidden(!collapsed)} />}
            </>}
          />
          {feedback}
          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden py-1">
            {root ? (
              <>
                <div className={fileQuery.active || mode !== "workspace" ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
                  {seenModes.has("workspace") ? (
                    <FileTreeRoot key={connectionKey} entry={workspaceRoot} selected={selected} onOpenDirectory={chooseDirectory} menu={fileMenu} revealKey={reveal?.mode === "workspace" ? reveal.id : undefined}>
                    <P4DirectoryTree
                      mode="workspace"
                      key={connectionKey}
                      selected={selected}
                      onSelect={choose}
                      onSelectDirectory={chooseDirectory}
                      fileSelection={fileSelection}
                      onResolved={resolveSelection}
                      reveal={reveal?.mode === "workspace" ? reveal : null}
                      menu={fileMenu}
                    />
                    </FileTreeRoot>
                  ) : null}
                </div>
                <div className={fileQuery.active || mode !== "depot" ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
                  {seenModes.has("depot") ? (
                    <FileTreeRoot key={connectionKey} entry={depotRoot} selected={selected} onOpenDirectory={chooseDirectory} menu={fileMenu} revealKey={reveal?.mode === "depot" ? reveal.id : undefined}>
                    <P4DirectoryTree
                      mode="depot"
                      key={connectionKey}
                      selected={selected}
                      onSelect={choose}
                      onSelectDirectory={chooseDirectory}
                      fileSelection={fileSelection}
                      onResolved={resolveSelection}
                      reveal={reveal?.mode === "depot" ? reveal : null}
                      menu={fileMenu}
                    />
                    </FileTreeRoot>
                  ) : null}
                </div>
                {fileQuery.active ? (
                  <FileTreeRoot key={`${mode}:${root}`} entry={mode === "depot" ? depotRoot : workspaceRoot} selected={selected} onOpenDirectory={chooseDirectory} menu={fileMenu} revealKey={query}>
                  {
                    fileQuery.searching ? (
                    <FileTreeSkeleton fill label={t("p4.searchingFiles")} />
                  ) : (
                    <>
                      {fileQuery.result?.scope ? (
                        <p className="px-3 py-1 text-[11px] text-muted-foreground">{p4DisplayText(fileQuery.result.scope)}</p>
                      ) : null}
                      {mode === "depot" && fileQuery.result?.truncated ? (
                        <p className="px-3 py-1 text-[11px] text-muted-foreground">{t("p4.showingTheFirst200Matches")}</p>
                      ) : null}
                      {fileQuery.result && fileQuery.result.hits.length === 0 ? (
                        !fileQuery.result.scope || fileQuery.result.scope.startsWith("In ") ? (
                          <p className="px-3 py-2 text-xs text-muted-foreground">{t("p4.noMatchingFiles")}</p>
                        ) : null
                      ) : (
                      <FilteredFileTree
                        fileSelection={fileSelection}
                        selectedClassName="p4-selected-row"
                        key={JSON.stringify([connectionKey,mode,query.trim()])}
                        depth={1}
                        nodes={searchNodes}
                        toPath={searchPath}
                        selected={selected}
                        onOpenFile={choose}
                        onOpenDirectory={chooseDirectory}
                        decorate={decorateSearchEntry}
                        onLoadDir={async (path) => {
                          if (!connection) return null;
                          try {
                            const depot = mode === "depot";
                            const next = depot
                              ? await p4.listDepot(path)
                              : await p4.listDir(relativeToRoot(root, path));
                            const shown = next.map(presentFile);
                            try {
                              const statuses = await p4Api.listingStatus(connection, path, depot);
                              return mergeListingStatus(shown, statuses, depot);
                            } catch {
                              return shown;
                            }
                          } catch (caught) {
                            const message = errorMessage(caught);
                            if (message && message !== "Login cancelled") notifyP4Error(message);
                            return null;
                          }
                        }}
                        menu={fileMenu}
                      />
                      )}
                      {mode === "workspace" && fileQuery.result?.truncated && <Button size="xs" variant="ghost" disabled={!workspaceQuery.next} onClick={workspaceQuery.next}>{t("common.loadMore")}</Button>}
                    </>
                  )
                  }
                  </FileTreeRoot>
                ) : null}
              </>
            ) : null}
          </div>
        </div>
      </ResizablePanel>
      <ResizableHandle hidden={collapsed} />
      <ResizablePanel id="p4-file-main" hidden={collapsed} defaultSize="77%" minSize="60%">
        <div className="absolute inset-0 flex min-h-0 flex-col">
          {children ?? (diffOpen && diffFiles.length ? <P4DiffStack files={diffFiles} onClose={() => setDiffOpen(false)} /> : <>
            <div className="flex h-10 shrink-0 items-center gap-3 border-b px-3">
              {selected ? <PreviewPath path={selected} /> :
                <span className="truncate text-[13px] text-muted-foreground">{t("p4.selectAFileOrFolder")}</span>}
              {selected && selectedIsFile ? <SegmentedControl label={t("p4.history.view")} value={fileView}
                onChange={setFileView}
                options={[{value:"file",label:t("git-files.file")},{value:"history",label:t("git-files.history")}]} /> : null}
            </div>
            {selected ? (
              selectedIsFile ? fileView === "file"
                ? <P4FileView key={`${connectionKey}:${selected}:${p4.filesEpoch}`} path={selected} />
                : <P4FileHistory key={`${connectionKey}:${p4.filesEpoch}`} path={selected} />
              : <P4DirectoryHistory key={`${connectionKey}:${selected}:${p4.filesEpoch}`} path={selected} />
            ) : (
              <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">{t("p4.openAFileOrFolderToSeeItsHistory")}</div>
            )}
          </>)}
        </div>
      </ResizablePanel>
      </ResizablePanelGroup>
      {revisionTarget ? <P4GetRevisionDialog target={revisionTarget} onClose={() => setRevisionTarget(null)} /> : null}
    </>
  );
}

function useP4DirectoryTree(mode: "workspace" | "depot", reveal: TreeReveal | null, onResolved: (path: string) => void) {
  const { connection, listDir, listDepot, filesEpoch } = useP4Pick(["connection", "listDir", "listDepot", "filesEpoch"]);
  const root = connection?.root ?? "";
  const depot = mode === "depot";
  const cache = useTreeCache(mode);
  const cached = connection ? cache?.get(connection) : undefined;
  const [entries, setEntries] = useState<Record<string, P4TreeEntry[]>>(() => cached?.epoch === filesEpoch ? cached.entries : {});
  const [open, setOpen] = useState<Set<string>>(() => new Set(cached?.open ?? []));
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState<ReadonlySet<string>>(() => new Set());
  const pending = useRef(new Set<string>());
  const openRef = useRef(open);
  const epochRef = useRef(cached?.epoch ?? filesEpoch);
  const liveRef = useRef(true);
  useEffect(() => {
    openRef.current = open;
  }, [open]);
  useEffect(() => {
    liveRef.current = true;
    return () => {
      liveRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (connection && entries[""]) cache?.set(connection, {entries, open: [...open], epoch: filesEpoch});
  }, [cache, connection, entries, filesEpoch, open]);


  const readDirectory = useCallback((path: string, onNames?: (entries: P4DirEntry[]) => void) =>
    depot ? listDepot(path) : listDir(path ? relativeToRoot(root, path) : "", onNames),
    [depot, listDepot, listDir, root],
  );

  const load = useCallback((path: string, live: () => boolean) => {
    const epoch = epochRef.current;
    return publishDirectory(path, depot, connection, names => readDirectory(path, names), setEntries,
      () => live() && epoch === epochRef.current);
  }, [connection, depot, readDirectory]);

  useEffect(() => {
    let live = true;
    void load("", () => live).catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [load]);

  useEffect(() => {
    if (epochRef.current === filesEpoch) return;
    epochRef.current = filesEpoch;
    let live = true;
    const visible = new Set(["", ...openRef.current, ...pending.current]);
    setEntries(current => Object.fromEntries(Object.entries(current).filter(([path]) => visible.has(path))));
    for (const path of visible) {
      void load(path, () => live).catch(() => {});
    }
    return () => { live = false; };
  }, [filesEpoch, load]);

  useRevealTree(reveal, readDirectory, setEntries, setOpen, onResolved, directories => {
    for (const [directory, shown] of Object.entries(directories)) {
      void annotateDirectory(directory, shown, depot, connection, setEntries,
        () => liveRef.current && epochRef.current === filesEpoch);
    }
  });

  function expand(path: string) {
    setOpen(current => new Set(current).add(path));
  }
  function collapse(path: string) {
    setOpen(current => withoutPath(current, path));
  }

  async function loadChildren(path: string, onLoaded?: () => void, onFailure?: () => void) {
    if (pending.current.has(path)) return;
    if (entries[path]) {
      onLoaded?.();
      return;
    }
    pending.current.add(path);
    setLoading(current => new Set(current).add(path));
    try {
      await load(path, () => liveRef.current);
      if (liveRef.current) onLoaded?.();
    } catch {
      if (liveRef.current) onFailure?.();
    } finally {
      pending.current.delete(path);
      if (liveRef.current) setLoading(current => withoutPath(current, path));
    }
  }

  return { entries, open, loading, failed, expand, collapse, loadChildren, isPending: (path: string) => pending.current.has(path) };
}

function withoutPath(paths: ReadonlySet<string>, path: string) {
  const next = new Set(paths);
  next.delete(path);
  return next;
}

function P4DirectoryTree({
  fileSelection,
  mode,
  selected,
  onSelect,
  onSelectDirectory,
  onResolved,
  reveal,
  menu,
}: {
  mode: "workspace" | "depot";
  selected: string | null;
  onSelect: (path: string) => void;
  fileSelection: FileTreeSelection;
  onSelectDirectory: (path: string) => void;
  onResolved: (path: string) => void;
  reveal: TreeReveal | null;
  menu: (entry: FileTreeEntry) => ReactNode;
}) {
  const { t } = useTranslation();
  const tree = useP4DirectoryTree(mode, reveal, onResolved);
  const { entries, open, loading } = tree;
  const workspace = mode === "workspace";
  const displayedEntries = useMemo(() => workspace ? includeVersionedParents(entries) : entries, [entries, workspace]);
  const loadingNames = useMemo(() => workspace ? new Set([...loading].filter(path => !entries[path])) : loading, [entries, loading, workspace]);

  function toggle(path: string) {
    if (!workspace && tree.isPending(path)) return;
    if (open.has(path)) {
      tree.collapse(path);
      return;
    }
    if (workspace) {
      tree.expand(path);
      void tree.loadChildren(path, undefined, () => tree.collapse(path));
    } else {
      void tree.loadChildren(path, () => tree.expand(path));
    }
  }

  if (!entries[""]) {
    if (tree.failed) {
      return <p className="px-3 py-2 text-xs text-muted-foreground">{t(workspace ? "p4.couldNotReadTheWorkspaceFolder" : "p4.couldNotReadTheDepot")}</p>;
    }
    return <FileTreeSkeleton fill label={t(workspace ? "p4.loadingWorkspace" : "p4.loadingDepot")} />;
  }
  return (
    <VirtualFileTree
      fileSelection={fileSelection}
      selectedClassName="p4-selected-row"
      dir=""
      depth={1}
      revealKey={reveal?.id}
      entries={displayedEntries}
      open={open}
      selected={selected}
      onToggle={(path) => void toggle(path)}
      onOpenFile={onSelect}
      onOpenDirectory={onSelectDirectory}
      loading={loadingNames}
      menu={menu}
    />
  );
}

function p4TreeTarget(path: string, dir: boolean) {
  if (!dir) return path;
  const trimmed = path.replace(/[/\\]+$/, "");
  if (trimmed.endsWith("...")) return trimmed;
  return trimmed.startsWith("//") ? `${trimmed}/...` : `${trimmed}${trimmed.includes("\\") ? "\\" : "/"}...`;
}

function TreeMode({
  mode,
  onMode,
}: {
  mode: "workspace" | "depot";
  onMode: (mode: "workspace" | "depot") => void;
}) {
  useTranslation();
  const order = useWorkspaceSelect(state => state.prefs.p4TreeOrder);
  const workspace = { value: "workspace", label: t("p4.workspace") } as const;
  const depot = { value: "depot", label: t("p4.depot") } as const;
  return (
    <SegmentedControl
      label={t("p4.fileTree")}
      value={mode}
      onChange={onMode}
      options={order === "workspaceFirst" ? [workspace, depot] : [depot, workspace]}
    />
  );
}

function depotPath(relative: string) {
  return relative ? `//${relative}` : "";
}

type TreeReveal = {
  id: number;
  mode: "workspace" | "depot";
  path: string;
  dir: boolean;
};

function useRevealTree(
  reveal: TreeReveal | null,
  load: (dir: string) => Promise<P4DirEntry[]>,
  setEntries: Dispatch<SetStateAction<Record<string, P4TreeEntry[]>>>,
  setOpen: Dispatch<SetStateAction<Set<string>>>,
  onResolved: (path: string) => void,
  onExpanded?: (directories: Record<string, P4TreeEntry[]>) => void,
) {
  const resolvedRef = useRef(onResolved);
  const expandedRef = useRef(onExpanded);
  useEffect(() => {
    resolvedRef.current = onResolved;
  }, [onResolved]);
  useEffect(() => {
    expandedRef.current = onExpanded;
  }, [onExpanded]);
  useEffect(() => {
    if (!reveal) return;
    let live = true;
    void expandTree(async (dir) => live ? (await load(dir)).map(presentFile) : [], reveal.path, reveal.dir)
      .then((result) => {
        if (!live) return;
        setEntries((current) => {
          const next = { ...current };
          for (const [dir, list] of Object.entries(result.entries)) {
            next[dir] = keepKnownStatus(current[dir], list);
          }
          return next;
        });
        setOpen((current) => {
          const next = new Set(current);
          for (const dir of result.open) next.add(dir);
          return next;
        });
        expandedRef.current?.(result.entries);
        if (result.path !== reveal.path) resolvedRef.current(result.path);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [reveal, load, setEntries, setOpen]);
}

function openedBelow(pending: P4Changelist[], folder: string, mode: "workspace" | "depot") {
  const prefix = folder === "//" ? "//" : normalizeTreePath(folder) + "/";
  const paths = new Set<string>();
  for (const change of pending) {
    for (const file of change.files) {
      const path = mode === "depot" ? file.depotPath : file.localPath;
      if (!file.shelved && path && normalizeTreePath(path).startsWith(prefix)) paths.add(path);
    }
  }
  return [...paths].sort();
}

function normalizeTreePath(path: string) {
  if (path.startsWith("//")) return path.replace(/\/+$/, "");
  return normalizeRepoPath(path).replace(/\\/g, "/").replace(/\/+$/, "");
}

async function expandTree(
  load: (dir: string) => Promise<P4TreeEntry[]>,
  target: string,
  openTarget: boolean,
) {
  const entries: Record<string, P4TreeEntry[]> = {};
  const open: string[] = [];
  const wanted = normalizeTreePath(target);
  let current = "";
  for (let depth = 0; depth < 40; depth += 1) {
    let children: P4TreeEntry[];
    try {
      children = await load(current);
    } catch {
      return { entries, open, path: target };
    }
    entries[current] = children;
    const exact = children.find((child) => normalizeTreePath(child.path) === wanted);
    if (exact) {
      if (openTarget && exact.dir) {
        open.push(exact.path);
        try {
          entries[exact.path] = await load(exact.path);
        } catch {
          // The folder stays selected even if its contents cannot be read.
        }
      }
      return { entries, open, path: exact.path };
    }
    const next = children.find(
      (child) => child.dir && wanted.startsWith(`${normalizeTreePath(child.path)}/`),
    );
    if (!next || next.path === current) return { entries, open, path: target };
    open.push(next.path);
    current = next.path;
  }
  return { entries, open, path: target };
}

function publishDirectory(
  directory: string,
  depot: boolean,
  connection: P4Connection | null,
  load: (onNames: (names: P4DirEntry[]) => void) => Promise<P4DirEntry[]>,
  setEntries: Dispatch<SetStateAction<Record<string, P4TreeEntry[]>>>,
  live: () => boolean,
) {
  return load(names => {
    if (!live()) return;
    // Existing rows keep their known status while a background refresh runs.
    setEntries(current => current[directory] ? current : { ...current, [directory]: names.map(presentFile) });
  }).then((next) => {
    if (!live()) return;
    const shown = next.map(presentFile);
    setEntries((current) => ({ ...current, [directory]: keepKnownStatus(current[directory], shown) }));
    void annotateDirectory(directory, shown, depot, connection, setEntries, live);
  });
}

async function annotateDirectory(
  directory: string,
  shown: P4TreeEntry[],
  depot: boolean,
  connection: P4Connection | null,
  setEntries: Dispatch<SetStateAction<Record<string, P4TreeEntry[]>>>,
  live: () => boolean,
) {
  if (!connection || (depot && !directory)) return;
  const statuses = await p4Api.listingStatus(connection, directory, depot).catch(() => []);
  if (!live()) return;
  const entries = mergeListingStatus(shown, statuses, depot);
  setEntries(current => current[directory] ? { ...current, [directory]: entries } : current);
}

function keepKnownStatus(previous: P4TreeEntry[] | undefined, next: P4TreeEntry[]) {
  if (!previous) return next;
  const prior = new Map(previous.map((entry) => [entry.path, entry]));
  return next.map((entry) => {
    const known = prior.get(entry.path);
    if (!known?.p4Status) return entry;
    return { ...entry, p4Status: known.p4Status, ignored: entry.ruleIgnored && !isVersioned(known.p4Status),
      nameClassName: known.nameClassName, icon: known.icon, iconTitle: known.iconTitle, suffix: known.suffix };
  });
}

function mergeListingStatus(entries: P4TreeEntry[], statuses: P4EntryStatus[], depot: boolean): P4TreeEntry[] {
  if (statuses.length === 0) return entries;
  const byPath = new Map<string, P4EntryStatus>();
  const byName = new Map<string, P4EntryStatus>();
  const nameKey = (name: string) => pathsIgnoreCase() ? name.toLowerCase() : name;
  for (const status of statuses) {
    byPath.set(depot ? status.path : normalizeRepoPath(status.path), status);
    if (depot) continue;
    const name = nameKey(status.path.split(pathsIgnoreCase() ? /[/\\]/ : /\//).pop() ?? "");
    if (name) byName.set(name, status);
  }
  return entries.map((entry) => {
    if (entry.dir) return entry;
    const found = depot ? byPath.get(entry.path)
      : byPath.get(normalizeRepoPath(entry.path)) ?? byName.get(nameKey(entry.name));
    if (!found && depot) return entry;
    const status = found?.status ?? "local";
    const detail = found?.detail || (found ? "" : "Not in the depot");
    return {
      ...entry,
      p4Status: status,
      ignored: entry.ruleIgnored && !isVersioned(status),
      ...fileDecoration(found ?? { status }),
      suffix: found ? <FileRevisionNumbers file={found} /> : undefined,
      iconTitle: detail ? <FileStatusTip text={detail} /> : undefined,
    };
  });
}

function isVersioned(status: string) {
  return status !== "" && status !== "local";
}

function includeVersionedParents(entries: Record<string, P4TreeEntry[]>) {
  const parents = new Set<string>();
  const separator = pathsIgnoreCase() ? "\\" : "/";
  for (const children of Object.values(entries)) {
    for (const entry of children) {
      if (entry.dir || !isVersioned(entry.p4Status)) continue;
      let path = normalizeRepoPath(entry.path);
      for (let slash = path.lastIndexOf(separator); slash > 0; slash = path.lastIndexOf(separator)) {
        path = path.slice(0, slash);
        parents.add(path);
      }
    }
  }
  return Object.fromEntries(Object.entries(entries).map(([directory, children]) => [directory, children.map(entry =>
    entry.dir && entry.ignored && parents.has(normalizeRepoPath(entry.path)) ? { ...entry, ignored: false } : entry,
  )]));
}

function pickStatusFlags(item?: P4StatusFlags): P4StatusFlags {
  return {
    haveRev: item?.haveRev,
    headRev: item?.headRev,
    openedForEdit: item?.openedForEdit,
    stale: item?.stale,
    conflict: item?.conflict,
    otherOpen: item?.otherOpen,
    otherLock: item?.otherLock,
    ourLock: item?.ourLock,
    shelved: item?.shelved,
  };
}

function decorateSearchEntry(node: SearchNode, entry: FileTreeEntry): FileTreeEntry {
  if (node.dir) return entry;
  return { ...entry, ...fileDecoration(node),
    suffix: <FileRevisionNumbers file={node} />,
    iconTitle: node.detail ? <FileStatusTip text={node.detail} /> : undefined };
}

function presentFile(entry: P4DirEntry): P4TreeEntry {
  return {
    path: entry.path,
    name: entry.name,
    dir: entry.dir,
    ruleIgnored: entry.ignored,
    p4Status: entry.status,
    ignored: entry.ignored && !isVersioned(entry.status),
    ...(!entry.dir && fileDecoration(entry)),
    suffix: entry.dir ? undefined : <FileRevisionNumbers file={entry} />,
    iconTitle: entry.detail ? <FileStatusTip text={entry.detail} /> : undefined,
  };
}
