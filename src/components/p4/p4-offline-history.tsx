import { useLayoutEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DatabaseIcon, GitBranchIcon } from "lucide-react";
import { PendingChangeHeader, PendingHeader } from "./pending-header";
import { PendingFiles, type PendingFile } from "./p4-pending-files";
import { P4StreamName } from "./p4-path-labels";
import { ShelfToggle } from "./p4-pending-shelf";
import { offlineWorkspace } from "@/lib/p4-workspace-scan";
import { useP4PendingExpansion } from "@/state/use-p4-pending-expansion";
import { useHistoryCache } from "./p4-tree-cache";
import { ChangelistColumns } from "./changelist-columns";
import { filterPendingChanges } from "@/lib/p4-pending-filter";
import { cn } from "@/lib/utils";
import { useTranslation } from "@/i18n";
import { forgetOfflineHistory, loadOfflineHistory, saveOfflineHistory } from "@/lib/p4-offline-history";
import { useP4Pick } from "@/state/p4-context";
import { ChangeItems, CopyItem } from "./p4-menu-items";

const noSelection = new Set<string>();

function toggle(id: string) {
  return (current: Set<string>) => {
    const next = new Set(current);
    if (!next.delete(id)) next.add(id);
    return next;
  };
}

export function OfflineHistory({ root, hidden, onTogglePreview, onFile }: {
  root: string;
  hidden: boolean;
  onTogglePreview: () => void;
  onFile: (path: string | null, cachedDiff: boolean) => void;
}) {
  const { t } = useTranslation();
  const { view, cachedChanges, offlineContext } = useP4Pick(["view", "cachedChanges", "offlineContext"]);
  const [saved, setSaved] = useState(() => loadOfflineHistory(root));
  const history = view === "submitted";

  const cache = useHistoryCache();
  const layout = !history && offlineContext ? cache?.pendingLayout.get(offlineContext.treeKey) : undefined;
  const [filter, setFilter] = useState(layout?.filter ?? "");
  const [viewport, setViewport] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (layout?.scrollTop && viewport) viewport.scrollTo({ top: layout.scrollTop });
  }, [layout, viewport]);
  const initial = history ? "" : offlineContext?.selectedChange ?? "";
  const [active, setActive] = useState(initial);
  const [selected, setSelected] = useState(history ? null : offlineContext?.selectedFile ?? null);
  const [shelved, setShelved] = useState(!!offlineContext?.selectedShelved);
  const { openChanges: expanded, shelvedOpen: shelves, setExpanded, setShelvedOpen: setShelves } =
    useP4PendingExpansion(history ? null : offlineContext?.treeKey ?? offlineWorkspace(root), initial);
  const changes = cachedChanges ?? saved;
  const needle = filter.trim().toLowerCase().replace(/^#/, "");
  const rows = !history && offlineContext ? filterPendingChanges([...offlineContext.pending.values()], filter, id => {
    const shelf = offlineContext.shelves[id];
    return shelf?.status === "ready" ? shelf.detail.files : [];
  }, offlineContext.treeKey.user) : (history ? changes?.submitted : changes?.pending)?.filter(change =>
    !needle || change.id.includes(needle) || change.description.toLowerCase().includes(needle) ||
    offlineContext?.users.get(change.id)?.toLowerCase().includes(needle) || change.files.some(file => file.depotPath.toLowerCase().includes(needle)));

  function toggleSaved() {
    try {
      if (saved) {
        forgetOfflineHistory(root);
        setSaved(null);
      } else if (cachedChanges) setSaved(saveOfflineHistory(root, cachedChanges));
    } catch {
      toast.error(t("p4.cacheFailed"));
    }
  }

  return <section className="absolute inset-0 flex min-h-0 flex-col">
    <PendingHeader filter={filter} changeFilter={setFilter} history={history} diffHidden={hidden} onTogglePreview={onTogglePreview}
      extra={changes && <Button size="icon-xs" variant="ghost" onClick={toggleSaved}
        aria-label={t(saved ? "p4.clearCache" : "p4.saveCache")}
        title={t(saved ? "p4.clearCache" : "p4.saveCache") + " · " + t(saved ? "p4.savedHint" : "p4.cachedHint")}>
        <DatabaseIcon className={saved ? "text-status-warning" : "text-muted-foreground"} />
      </Button>} />
    <div ref={setViewport} className="min-h-0 flex-1 scroll-pt-7 overflow-auto px-1 pb-1">
      <ChangelistColumns view={history ? "submitted" : "pending"} expandable>
        {!rows?.length && <p className="p-3 text-sm text-muted-foreground">{t(needle ? "p4.noCachedMatches" : "p4.noCache")}</p>}
        <div role="list" className="pt-1">
          {rows?.map(change => {
            const { id } = change;
            const snapshot = history ? undefined : offlineContext?.pending.get(id);
            const shelf = offlineContext?.shelves[id];
            const detail = shelf?.status === "ready" ? shelf.detail : undefined;
            const files: PendingFile[] = snapshot ? snapshot.files.filter(file => !file.shelved)
              : change.files.map(file => ({ action: "", status: "", detail: "", shelved: false, ...file }));
            const open = expanded.has(id);
            const current = active === id;
            const user = offlineContext?.users.get(id) || "—";
            const fileRows = (items: PendingFile[], shelfRow: boolean) =>
              <PendingFiles files={items} changeId={id} picked={noSelection} viewport={viewport}
                selectedPath={current ? selected : null} selectedShelved={shelved} className={shelfRow ? "pl-12" : "pl-7"}
                onSelect={(_, path) => {
                  setActive(id);
                  setSelected(path);
                  setShelved(shelfRow);
                  const file = shelfRow ? undefined : snapshot?.files.find(item => !item.shelved && item.depotPath === path);
                  onFile(file?.localPath || null, !history && id === offlineContext?.selectedChange &&
                    path === offlineContext.selectedFile && shelfRow === offlineContext.selectedShelved);
                }}
                menu={(_, file) => <ContextMenuContent><CopyItem value={file.path} label={t("p4.copyFilePath")} /></ContextMenuContent>} />;
            return <div role="listitem" key={id}>
              <ContextMenu>
                <ContextMenuTrigger asChild>
                  <div className={cn("flex items-center rounded-md pe-2 hover:bg-muted/70",
                    current && "p4-selected-row font-medium", current && selected && "p4-selected-parent")}>
                    <PendingChangeHeader change={snapshot ?? change} files={files} user={user} active={current} open={open}
                      onToggle={() => setExpanded(toggle(id))}
                      onSelect={() => {
                        setActive(id);
                        setSelected(null);
                        onFile(null, false);
                        setExpanded(toggle(id));
                      }} />
                  </div>
                </ContextMenuTrigger>
                <ContextMenuContent><ChangeItems id={id} description={change.description} submitted={false} /></ContextMenuContent>
              </ContextMenu>
              {open && <>
                {history && change.description.includes("\n") && <p className="whitespace-pre-wrap break-words px-7 py-1 text-xs text-muted-foreground">{change.description}</p>}
                {snapshot?.stream && <StreamRow path={snapshot.stream.path} label={t("p4.streamWork.title")} />}
                {fileRows(files, false)}
                {snapshot && id !== "default" && <>
                  <ShelfToggle exists={snapshot.shelved} open={!!detail && shelves.has(id)}
                    count={detail ? detail.files.length + Number(!!detail.shelvedStream) : snapshot.shelved ? null : 0}
                    onToggle={detail ? () => setShelves(toggle(id)) : undefined} />
                  {detail?.shelvedStream && shelves.has(id) && <StreamRow path={detail.shelvedStream.path} label={t("p4.streamWork.shelved")} />}
                  {detail && shelves.has(id) && fileRows(detail.files, true)}
                </>}
              </>}
            </div>;
          })}
        </div>
      </ChangelistColumns>
    </div>
  </section>;
}

function StreamRow({ path, label }: { path: string; label: string }) {
  return <div className="flex w-full items-center gap-2 py-1.5 pl-9 pr-2 text-xs">
    <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
    <span className="min-w-0 flex-1 truncate">{label}</span>
    <P4StreamName path={path} />
  </div>;
}
