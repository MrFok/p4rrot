import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { FilePenIcon, FolderOpenIcon, RefreshCwIcon, WifiIcon } from "lucide-react";
import { toast } from "sonner";
import { FileTreeRoot, VirtualFileTree, type FileTreeEntry } from "@/components/file-tree";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { useTranslation } from "@/i18n";
import { joinRoot } from "@/lib/file-search";
import { normalizeRepoPath } from "@/lib/format";
import { gitApi } from "@/lib/git";
import { p4ActionStatus, p4Api } from "@/lib/p4";
import { onWorkspaceAction } from "@/lib/p4-navigation";
import { beginOfflineEdit, offlineEditPending, offlineFiles, offlineWorkspace, rememberOfflineFile, watchOfflineEdits } from "@/lib/p4-workspace-scan";
import { useP4Pick } from "@/state/p4-context";
import { useWorkspacePick } from "@/state/workspace-context";
import type { P4DirEntry, P4File } from "@/types/p4";
import { CopyItem } from "./p4-menu-items";
import { OfflineHistory } from "./p4-offline-history";
import { useTreeCache } from "./p4-tree-cache";
import { FileRevisionNumbers } from "./file-revision-numbers";
import { fileDecoration } from "./file-status-icon";
import { PreviewPath, PreviewToggle } from "./p4-preview-controls";
import { usePreviewHidden } from "./use-preview-hidden";
import { diffLabels } from "./p4-diff-labels";
import { P4Diff } from "./p4-diff";
import { useExpansion, useExpansionScope } from "@/state/use-p4-expansion";
import { useDirectoryExpansion } from "./use-directory-expansion";
import { localNavigation as navigation, localPath } from "./local-navigation";
import { useContext } from "react";
import { DiffTabHost } from "./p4-diff-tab";
import { AddToFocus, FocusContext, FocusPanel, FocusProvider } from "./focus-tabs";
import { TreeLayout, TreeToolbar } from "./tree-mode";
import { usePanelGroupLayout } from "@/state/use-panel-group-layout";

function below(path: string, folder: string) {
  return path.startsWith(folder + "/") || path.startsWith(folder + "\\");
}

function survivesListing(path: string, folder: string, files: P4DirEntry[]) {
  if (folder && !below(path, folder)) return true;
  const relative = folder ? path.slice(folder.length + 1) : path;
  const [name, child] = relative.split(/[/\\]/);
  return files.some(file => file.name === name && file.dir === (child !== undefined));
}

export function P4Offline() {
  const { activeTab } = useWorkspacePick(["activeTab"]);
  const { offlineContext, view } = useP4Pick(["offlineContext", "view"]);
  if (activeTab.kind !== "repo") return null;
  const owner = offlineContext?.treeKey ?? offlineWorkspace(activeTab.path);
  if (typeof owner === "string") return <LocalFiles key={activeTab.path} root={activeTab.path} />;
  const connection = { server: "", stream: null, charset: "", ...owner };
  return <div className="flex h-full min-h-0 flex-col">
    <FocusProvider key={JSON.stringify(owner)} connection={connection}>
      <DiffTabHost view={view}><LocalFiles root={activeTab.path} /></DiffTabHost>
    </FocusProvider>
  </div>;
}

function LocalFiles({ root }: { root: string }) {
  const { t } = useTranslation();
  const { view, setView, reconnectAndReview, offlineContext } = useP4Pick(["view", "setView", "reconnectAndReview", "offlineContext"]);
  const focus = useContext(FocusContext);
  const cache = useTreeCache("workspace");
  const snapshot = offlineContext && cache?.get(offlineContext.treeKey);
  const folders = useMemo(() => new Map(Object.entries(snapshot?.entries ?? {}).map(([folder, files]) =>
    [normalizeRepoPath(folder), files])), [snapshot]);
  const pending = useMemo(() => {
    const files = new Map<string, P4File>();
    offlineContext?.pending.forEach(change => {
      for (const file of change.files) {
        if (!file.shelved && file.localPath) files.set(normalizeRepoPath(file.localPath), file);
      }
    });
    return files;
  }, [offlineContext]);
  const [entries, setEntries] = useState<Record<string, FileTreeEntry[]>>({});
  const [workspace] = useState(() => offlineWorkspace(root));
  const scope = useExpansionScope(offlineContext?.treeKey ?? workspace);
  const [previewHidden, setPreviewHidden] = usePreviewHidden(offlineContext?.treeKey ?? workspace, "workspace");
  const [treeHidden, setTreeHidden] = usePreviewHidden(offlineContext?.treeKey ?? workspace, "tree");
  const collapsed = view === "workspace" && previewHidden;
  const [epoch, setEpoch] = useState(0);
  const [showSnapshot, setShowSnapshot] = useState(view === "pending");
  const [query, setQuery] = useState("");
  const key = normalizeRepoPath(root);
  const [selected, setSelected] = useState(() => navigation.get(key) ?? "");
  useLayoutEffect(() => {
    navigation.set(key, selected);
  }, [key, selected]);
  const [edits, setEdits] = useState(() => offlineFiles(workspace));
  const editing = useSyncExternalStore(watchOfflineEdits, () => offlineEditPending(root));
  const [error, setError] = useState("");
  const load = useCallback((folder: string, live: () => boolean) =>
    p4Api.offlineList(root, folder).then(files => {
      if (!live()) return;
      const known = folders.get(folder ? normalizeRepoPath(joinRoot(root, folder)) : "");
      const statuses = new Map(known?.map(file => [normalizeRepoPath(file.path), file]));
      const rows = files.map(file => {
        if (file.dir) return file;
        const path = normalizeRepoPath(joinRoot(root, file.path));
        const cached = statuses.get(path);
        if (cached && !cached.dir) {
          const { nameClassName, icon, iconTitle, suffix, ignored } = cached;
          return { ...file, nameClassName, icon, iconTitle, suffix, ignored };
        }
        const opened = pending.get(path);
        return opened ? { ...file, ...fileDecoration(opened, p4ActionStatus(opened.action)),
          suffix: <FileRevisionNumbers file={opened} prefix="" /> } : file;
      });
      setEntries(current => ({ ...current, [folder]: rows }));
      setSelected(path => survivesListing(path, folder, files) ? path : "");
      return files;
    }).catch(error => {
      if (live()) setError(t("p4.offlineReadError"));
      throw error;
    }), [folders, pending, root, t]);
  const state = useExpansion(scope, "workspace");
  const tree = useDirectoryExpansion({ scope, state, mode: "workspace", active: true, epoch, entries, load });

  function selectLocal(path: string) {
    setShowSnapshot(false);
    setSelected(path);
  }

  function reveal(path: string | null, cachedDiff = false) {
    setShowSnapshot(cachedDiff);
    const relative = path ? localPath(root, path) : "";
    setSelected(relative);
    if (!relative) return;
    const parents = [...relative.matchAll(/[/\\]/g)].map(part => relative.slice(0, part.index));
    tree.reveal(parents);
  }

  const checkout = useCallback(async (path: string) => {
    if (!path || edits.includes(path)) return;
    const release = beginOfflineEdit(root);
    if (!release) return;
    setError("");
    try {
      await p4Api.offlineEdit(root, path);
      try {
        setEdits(rememberOfflineFile(workspace, path));
      } catch {
        setEdits(current => [...current, path]);
        setError(t("p4.offlineTrackingError"));
      }
      setView("pending");
    } catch {
      setError(t("p4.offlineEditError"));
    } finally {
      release();
    }
  }, [edits, root, workspace, setView, t]);

  const parent = selected.slice(0, Math.max(0, selected.lastIndexOf("/"), selected.lastIndexOf("\\")));
  const available = entries[parent]?.some(file => !file.dir && file.path === selected);
  useEffect(() => onWorkspaceAction("checkout", () => {
    if (!focus?.active && available) void checkout(selected);
  }), [available, checkout, selected, focus?.active]);

  const label = (path: string) => tracked.has(path) ? t("p4.needsReview") : t("p4.checkOut");
  const editor = (file: string) => void gitApi.openInEditor(joinRoot(root, file)).catch(() => toast.error(t("p4.editorFailed")));
  function menu(item: FileTreeEntry) {
    const path = joinRoot(root, item.path);
    return <ContextMenuContent>
      <AddToFocus path={path} dir={item.dir} mode="workspace" />
      {!item.dir && <>
        <ContextMenuItem disabled={editing || edits.includes(item.path)} onSelect={() => void checkout(item.path)}>
          <FilePenIcon />{label(item.path)}
        </ContextMenuItem>
        <ContextMenuItem onSelect={() => editor(item.path)}>{t("git-files.openEditor")}</ContextMenuItem>
      </>}
      <ContextMenuItem onSelect={() => {
        void (item.dir ? gitApi.openInFileManager(path) : gitApi.revealInFileManager(path)).catch(() => toast.error(t("p4.offlineReadError")));
      }}><FolderOpenIcon />{t("p4.fileExplorer")}</ContextMenuItem>
      <CopyItem value={path} label={t("p4.copyFilePath")} />
    </ContextMenuContent>;
  }

  const needle = query.trim().toLowerCase();
  const visible = needle ? Object.fromEntries(Object.entries(entries).map(([dir, files]) =>
    [dir, files.filter(file => file.dir || file.name.toLowerCase().includes(needle))])) : entries;
  const tracked = new Set(edits);
  const rootEntry = { path: "", name: root.split(/[/\\]/).filter(Boolean).at(-1) || root, dir: true };
  const diff = view === "pending" && showSnapshot ? offlineContext?.diff : null;
  const captions = diff && !("unavailable" in diff) && offlineContext?.selectedFile
    ? diffLabels(offlineContext.selectedShelved
      ? { kind: "shelf", changeId: offlineContext.selectedChange, path: offlineContext.selectedFile }
      : { kind: "opened", path: offlineContext.selectedFile }, diff, offlineContext.selectedChange)
    : undefined;
  const showLocal = selected && !diff;
  const empty = !selected && !diff && !edits.length && !error;
  const review = (
    <section className="absolute inset-0 flex min-h-0 flex-col">
      <header className={`flex min-h-10 flex-wrap items-center gap-1 px-3 py-1 ${diff ? "order-last border-t" : empty ? "absolute inset-x-0 top-0" : "border-b"}`}>
        {diff && <span className="text-xs text-status-warning">{t("p4.offlineCachedDiff")}</span>}
        {showLocal && <PreviewPath path={joinRoot(root, selected)} />}
        <Button className="ml-auto" size="icon-xs" variant="ghost" aria-label={t("p4.refresh")} onClick={() => {
          setError("");
          setEpoch(current => current + 1);
        }}><RefreshCwIcon /></Button>
        <Button size="xs" variant="ghost" disabled={editing} onClick={reconnectAndReview}><WifiIcon />{t("p4.onlineReview")}</Button>
      </header>
      {error && <p role="alert" className="px-3 py-2 text-xs text-destructive">{error}</p>}
      {showLocal && <div className="flex flex-wrap items-center gap-2 border-b px-3 py-1 text-xs">
        {!tracked.has(selected) && <Button size="xs" variant="outline" title={t("p4.offlineHint")}
          disabled={!available || editing} onClick={() => void checkout(selected)}>
          <FilePenIcon />{t("p4.checkOut")}
        </Button>}
        <Button size="xs" variant="ghost" disabled={!available} onClick={() => editor(selected)}>{t("git-files.openEditor")}</Button>
        <span className="text-muted-foreground" title={t("p4.offlineHint")}>{t("p4.offlineLocal")}</span>
      </div>}
      {edits.length > 0 && <details className="order-1 max-h-[40%] overflow-auto border-b px-3 text-xs">
        <summary className="cursor-pointer py-2 text-status-warning">{t("p4.needsReview")} ({edits.length})</summary>
        {edits.map(path => <ContextMenu key={path}><ContextMenuTrigger asChild>
          <button title={path} className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-muted"
            onClick={() => reveal(joinRoot(root, path))} onDoubleClick={() => editor(path)}>
            <FilePenIcon className="size-3.5 text-status-warning" /><span className="truncate">{path}</span>
          </button>
        </ContextMenuTrigger>{menu({ path, name: path, dir: false })}</ContextMenu>)}
      </details>}
      {diff ? <div className="relative min-h-0 flex-1">
        <P4Diff cached diff={diff} captions={captions} loading={false} empty={t("p4.noDifferencesInThisFile")} />
      </div> : !selected && <div className="flex flex-1 items-center justify-center p-6 text-sm text-muted-foreground">{t("p4.selectAFile")}</div>}
    </section>
  );
  if (focus?.active) return <FocusPanel offline connection={focus.connection} reveal={item => {
    focus.select();
    setTreeHidden(false);
    setQuery("");
    reveal(item.path);
  }} />;
  return <TreeLayout hidden={treeHidden} onShow={() => setTreeHidden(false)} previewHidden={collapsed}
    tree={
      <div className="absolute inset-0 flex min-h-0 flex-col">
        <TreeToolbar mode="workspace" query={query} onQuery={setQuery} onHide={() => setTreeHidden(true)}>
          {view === "workspace" && <PreviewToggle panel="p4-file-main" hidden={collapsed} onToggle={() => setPreviewHidden(!collapsed)} />}
        </TreeToolbar>
        <div className="flex min-h-0 flex-1 flex-col py-1">
          <FileTreeRoot expansion={{ expanded: tree.expanded, onToggle: () => tree.toggle("") }}
            entry={rootEntry} selected={selected || null} onOpenDirectory={() => selectLocal("")} menu={menu}>
            <VirtualFileTree dir="" depth={1} entries={visible} open={tree.open} loading={tree.loading} selected={selected || null}
              selectedClassName="p4-selected-row"
              fileSelection={{ paths: new Set(selected ? [selected] : []), onClick: selectLocal, onDoubleClick: editor }}
              onOpenFile={selectLocal} onToggle={tree.toggle} menu={menu}
              trailing={item => tracked.has(item.path) && <FilePenIcon aria-label={t("p4.needsReview")} className="size-3.5 text-amber-500" />} />
          </FileTreeRoot>
        </div>
      </div>
  }>
      {view === "workspace" ? review : <OfflinePanels key={view} root={root} onFile={reveal} history={view === "submitted"}>{review}</OfflinePanels>}
  </TreeLayout>;
}

function OfflinePanels({ root, history, onFile, children }: { root: string; onFile: (path: string | null, cachedDiff: boolean) => void; history: boolean; children: React.ReactNode }) {
  const { offlineContext } = useP4Pick(["offlineContext"]);
  const [hidden, setHidden] = usePreviewHidden(offlineContext?.treeKey ?? offlineWorkspace(root), history ? "submitted" : "pending");
  const layout = usePanelGroupLayout(history ? "p4Submitted" : "p4Pending");
  return <ResizablePanelGroup {...layout} disabled={hidden} orientation="horizontal" className="min-h-0 min-w-0 flex-1">
    <ResizablePanel id={history ? "p4-submitted-list" : "p4-pending-tree"} defaultSize={history ? "40%" : "42%"}
      minSize={history ? "28%" : "265px"} maxSize={history ? "56%" : "68%"}>
      <OfflineHistory root={root} hidden={hidden} onTogglePreview={() => setHidden(!hidden)} onFile={onFile} />
    </ResizablePanel>
    <ResizableHandle hidden={hidden} />
    <ResizablePanel hidden={hidden} id={history ? "p4-submitted-main" : "p4-diff"} defaultSize={history ? "60%" : "58%"} minSize={history ? "36%" : "30%"}>
      {children}
    </ResizablePanel>
  </ResizablePanelGroup>;
}
