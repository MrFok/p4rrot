import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { FilePenIcon, FolderOpenIcon, RefreshCwIcon, WifiIcon } from "lucide-react";
import { toast } from "sonner";
import { FileTreeFilter, FileTreeRoot, VirtualFileTree, type FileTreeEntry } from "@/components/file-tree";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { useTranslation } from "@/i18n";
import { joinRoot } from "@/lib/file-search";
import { normalizeRepoPath } from "@/lib/format";
import { gitApi } from "@/lib/git";
import { p4Api } from "@/lib/p4";
import { onWorkspaceAction } from "@/lib/p4-navigation";
import { offlineFiles, offlineWorkspace, rememberOfflineFile } from "@/lib/p4-workspace-scan";
import { useP4Pick } from "@/state/p4-context";
import { useWorkspacePick } from "@/state/workspace-context";
import type { P4DirEntry } from "@/types/p4";
import { CopyItem } from "./p4-menu-items";
import { OfflineHistory } from "./p4-offline-history";

const navigation = new Map<string, { open: Set<string>; selected: string }>();

function below(path: string, folder: string) {
  return path.startsWith(folder + "/") || path.startsWith(folder + "\\");
}

function survivesListing(path: string, folder: string, files: P4DirEntry[], directory: boolean) {
  if (folder && !below(path, folder)) return true;
  const relative = folder ? path.slice(folder.length + 1) : path;
  const [name, child] = relative.split(/[/\\]/);
  return files.some(file => file.name === name && file.dir === (directory || child !== undefined));
}

export function P4Offline() {
  const { activeTab } = useWorkspacePick(["activeTab"]);
  return activeTab.kind === "repo" ? <LocalFiles key={activeTab.path} root={activeTab.path} /> : null;
}

function LocalFiles({ root }: { root: string }) {
  const { t } = useTranslation();
  const { view, setView, reconnectAndReview } = useP4Pick(["view", "setView", "reconnectAndReview"]);
  const [entries, setEntries] = useState<Record<string, P4DirEntry[]>>({});
  const key = normalizeRepoPath(root);
  const [open, setOpen] = useState(() => navigation.get(key)?.open ?? new Set<string>());
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(() => navigation.get(key)?.selected ?? "");
  useLayoutEffect(() => {
    navigation.set(key, { open, selected });
  }, [key, open, selected]);
  const [workspace] = useState(() => offlineWorkspace(root));
  const [edits, setEdits] = useState(() => offlineFiles(workspace));
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const requests = useRef(new Map<string, symbol>());
  const busy = useRef(false);
  const load = useCallback(function read(folder: string) {
    const token = Symbol();
    requests.current.set(folder, token);
    return p4Api.offlineList(root, folder).then(files => {
      if (requests.current.get(folder) !== token) return;
      setEntries(current => ({ ...current, [folder]: files }));
      setOpen(current => new Set([...current].filter(path => survivesListing(path, folder, files, true))));
      setSelected(path => survivesListing(path, folder, files, false) ? path : "");
      const restored = navigation.get(key);
      for (const file of files) {
        if (file.dir && (restored?.open.has(file.path) || below(restored?.selected ?? "", file.path))) {
          void read(file.path);
        }
      }
    }).catch(() => {
      if (requests.current.get(folder) === token) setError(t("p4.offlineReadError"));
    });
  }, [key, root, t]);

  useEffect(() => {
    const pending = requests.current;
    void load("");
    return () => pending.clear();
  }, [load]);

  function toggle(path: string) {
    const next = new Set(open);
    if (!next.delete(path)) {
      next.add(path);
      void load(path);
    }
    setOpen(next);
  }

  const checkout = useCallback(async (path: string) => {
    if (!path || busy.current || edits.includes(path)) return;
    busy.current = true;
    setEditing(true);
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
      busy.current = false;
      setEditing(false);
    }
  }, [edits, root, workspace, setView, t]);

  useEffect(() => onWorkspaceAction("checkout", () => void checkout(selected)), [checkout, selected]);

  const label = (path: string) => tracked.has(path) ? t("p4.needsReview") : t("p4.checkOut");
  const editor = (file: string) => void gitApi.openInEditor(joinRoot(root, file)).catch(() => toast.error(t("p4.editorFailed")));
  function menu(item: FileTreeEntry) {
    const path = joinRoot(root, item.path);
    return <ContextMenuContent>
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
  return <ResizablePanelGroup orientation="horizontal" className="min-h-0 min-w-0 flex-1">
    <ResizablePanel id="p4-tree" defaultSize="23%" minSize="185px" maxSize="38%">
      <div className="absolute inset-0 flex min-h-0 flex-col">
        <FileTreeFilter title={t("p4.workspace")} query={query} onQuery={setQuery} placeholder={t("p4.filterFiles")} />
        <div className="flex min-h-0 flex-1 flex-col py-1">
          <FileTreeRoot entry={rootEntry} selected={selected || null} onOpenDirectory={() => setSelected("")} menu={menu}>
            <VirtualFileTree dir="" depth={1} entries={visible} open={open} selected={selected || null}
              selectedClassName="p4-selected-row"
              onOpenFile={setSelected} onToggle={toggle} menu={menu}
              trailing={item => tracked.has(item.path) && <FilePenIcon aria-label={t("p4.needsReview")} className="size-3.5 text-amber-500" />} />
          </FileTreeRoot>
        </div>
      </div>
    </ResizablePanel>
    <ResizableHandle withHandle />
    <ResizablePanel id="p4-offline-changes">
      <section className="absolute inset-0 flex min-h-0 flex-col">
        <header className="flex min-h-10 flex-wrap items-center gap-2 border-b px-3 py-1.5">
          <h2 className="text-sm font-medium">{t(view === "submitted" ? "p4.submitted" : view === "workspace" ? "p4.workspace" : "p4.pending")}</h2>
          <Button size="icon-xs" variant="ghost" aria-label={t("p4.refresh")} onClick={() => {
            setError("");
            void load("");
          }}><RefreshCwIcon /></Button>
          <Button className="ml-auto" size="xs" disabled={editing} onClick={reconnectAndReview}><WifiIcon />{t("p4.onlineReview")}</Button>
        </header>
        <div className="min-h-0 flex-1 overflow-auto p-4 text-xs">
          <p className="text-muted-foreground">{t("p4.offlineHint")}</p>
          {error && <p role="alert" className="my-2 text-destructive">{error}</p>}
          {selected && <div className="mt-3 flex flex-wrap items-center gap-2 border-y py-2">
            <span className="min-w-0 flex-1 truncate font-mono" title={selected}>{selected}</span>
            <Button size="xs" variant="outline" disabled={editing || tracked.has(selected)} onClick={() => void checkout(selected)}>
              <FilePenIcon />{label(selected)}
            </Button>
            <Button size="xs" variant="outline" onClick={() => editor(selected)}>{t("git-files.openEditor")}</Button>
          </div>}
          {edits.length > 0 && <div className="mt-4">
            <h3 className="mb-1 font-semibold text-amber-600 dark:text-amber-400">{t("p4.needsReview")} ({edits.length})</h3>
            {edits.map(path => <ContextMenu key={path}><ContextMenuTrigger asChild>
              <button className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left hover:bg-muted" onClick={() => setSelected(path)}>
                <FilePenIcon className="size-3.5 text-amber-500" /><span className="truncate font-mono">{path}</span>
              </button>
            </ContextMenuTrigger>{menu({ path, name: path, dir: false })}</ContextMenu>)}
          </div>}
          <OfflineHistory root={root} />
        </div>
      </section>
    </ResizablePanel>
  </ResizablePanelGroup>;
}
