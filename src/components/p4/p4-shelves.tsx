import { usePanelGroupLayout } from "@/state/use-panel-group-layout";
import { ChangeItems, FileItems } from "./p4-menu-items";
import { useShelfComparison } from "./p4-compare-shelf";
import { openP4File } from "@/lib/p4-open-file";
import { revealFile } from "@/lib/p4-navigation";
import { useHistoryCache } from "./p4-tree-cache";
import { PreviewToggle } from "./p4-preview-controls";
import { usePreviewHidden } from "./use-preview-hidden";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { RestoreShelfDialog } from "./p4-restore-shelf-dialog";
import { P4StreamName, ShelfFilePath } from "./p4-path-labels";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArchiveRestoreIcon, GitBranchIcon, RefreshCwIcon } from "lucide-react";
import { useTranslation } from "@/i18n";
import { CommitMessage } from "@/components/commit-message";
import { AuthorName } from "@/components/revision-meta";
import { ChangeBadge } from "@/components/p4/change-badge";
import { P4Diff } from "@/components/p4/p4-diff";
import { P4FilterMenu, withCurrent } from "@/components/p4/p4-filter-menu";
import { P4StreamDiffDialog } from "@/components/p4/p4-stream-work";
import { FileStatusIcon } from "@/components/p4/file-status-icon";
import { Button } from "@/components/ui/button";
import { HoverTip } from "@/components/ui/tooltip";
import { Presets } from "./workspace-lists";
import { Input } from "@/components/ui/input";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { ChangelistColumns, ChangelistRow } from "./changelist-columns";
import { p4ActionStatus, sharedDepotDirectory } from "@/lib/p4";
import { p4DisplayError } from "@/lib/p4-operation-preview";
import { cn } from "@/lib/utils";
import { useP4 } from "@/state/p4-context";
import type { FileDiff } from "@/types/diff";
import type { P4ChangePage, P4Changelist } from "@/types/p4";
import type { P4StreamDiffRequest } from "@/types/p4-stream-specs";

export function P4Shelves() {
  const { connection } = useP4();
  return <ShelfBrowser key={JSON.stringify(connection)} />;
}

function ShelfBrowser() {
  const panels = usePanelGroupLayout("p4Shelves");
  const { t } = useTranslation();
  const { connection, listShelves, listUsers, listClients, shelfDetail, shelfDiff } = useP4();
  const [hidden, setHidden] = usePreviewHidden(connection, "shelves");
  const [streamDiff, setStreamDiff] = useState<P4StreamDiffRequest | null>(null);
  const comparison = useShelfComparison(connection);
  const [restoring, setRestoring] = useState(false);
  const cache = useHistoryCache()?.shelves;
  const [saved] = useState(() => connection ? cache?.get(connection) : undefined);
  const [user, setUser] = useState(saved?.user ?? "");
  const [client, setClient] = useState(saved?.client ?? "");
  const [users, setUsers] = useState<string[]>([]);
  const [clients, setClients] = useState<string[]>([]);
  const [query, setQuery] = useState(saved?.query ?? "");
  const [page, setPage] = useState<P4ChangePage | null>(null);
  const [detail, setDetail] = useState<P4Changelist | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diffGeneration, refreshDiff] = useState(0);
  const [diffResult, setDiffResult] = useState<{ key: string; value?: FileDiff | null; error?: string }>({ key: "", value: null });
  const [loading, setLoading] = useState(true);
  const [requested, setRequested] = useState<{ id: string; direct: boolean; preferred?: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(false);
  const generation = useRef(0);
  const detailGeneration = useRef(0);
  const filter = useRef({ user: "", client: "" });
  const loaded = useRef({ users: false, clientsFor: "" });
  const invalidateRequests = useCallback(() => { ++generation.current; ++detailGeneration.current; }, []);
  const detailId = detail?.id ?? "";
  const selectedId = requested?.id ?? detailId;
  const directory = useMemo(() => sharedDepotDirectory(detail?.files ?? []), [detail?.files]);
  const diffKey = detailId && file ? JSON.stringify([detailId, file, diffGeneration]) : "";
  const diff = diffResult.key === diffKey ? diffResult.value ?? null : null;
  const diffError = diffResult.key === diffKey ? diffResult.error : null;
  const needle = query.trim().replace(/^#(?=\d+$)/, "").toLowerCase();
  const changes = useMemo(() => (page?.changes ?? []).filter(entry => !needle || [entry.id, entry.description, entry.user, entry.client].some(value => value.toLowerCase().includes(needle))), [page, needle]);

  const load = useCallback(async (owner: string, workspace: string, before: number | null) => {
    const token = ++generation.current;
    if (!before) { refreshDiff(id => id + 1); ++detailGeneration.current; setDetail(null); setFile(null); setPage(null); setRequested(null); setRestoring(false); }
    setLoading(true); setError(null);
    try {
      const next = await listShelves(owner, workspace, before);
      if (mounted.current && token === generation.current) {
        filter.current = { user: owner, client: workspace };
        setPage(old => before && old ? { ...next, changes: [...old.changes, ...next.changes.filter(item => !old.changes.some(previous => item.id === previous.id))] } : next);
        return next;
      }
    } catch (caught) { if (mounted.current && token === generation.current) setError(p4DisplayError(caught)); }
    finally { if (mounted.current && token === generation.current) setLoading(false); }
  }, [listShelves]);

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const select = useCallback((id: string, direct = false, preferred?: string) => {
    ++detailGeneration.current;
    refreshDiff(value => value + 1);
    if (direct) { ++generation.current; setLoading(false); }
    setRequested({ id, direct, preferred }); setError(null); setDetail(null); setFile(null);
  }, []);

  useEffect(() => {
    if (hidden || !requested) return;
    const { id, direct, preferred } = requested;
    const token = detailGeneration.current;
    let live = true;
    void shelfDetail(id).then(next => {
      if (!live || token !== detailGeneration.current) return;
      setDetail(next);
      setFile(next.files.find(entry => entry.depotPath === preferred)?.depotPath ?? next.files[0]?.depotPath ?? null);
      if (direct || preferred) setPage(old => {
        if (preferred && old?.changes.some(entry => entry.id === next.id)) return old;
        return { changes: [next, ...(old?.changes.filter(entry => entry.id !== next.id) ?? [])], hasMore: old?.hasMore ?? false, scannedThrough: old?.scannedThrough ?? null };
      });
      setRequested(null);
    }).catch((caught: unknown) => {
      if (!live || token !== detailGeneration.current) return;
      setError(p4DisplayError(caught));
      setRequested(null);
    });
    return () => { live = false; };
  }, [hidden, requested, shelfDetail]);

  useEffect(() => {
    let live = true;
    void Promise.resolve().then(async () => {
      if (!live) return;
      const restore = connection && cache?.get(connection);
      if (connection) cache?.delete(connection);
      const request = load(user, client, null);
      const token = detailGeneration.current;
      const result = await request;
      if (result && restore && live && token === detailGeneration.current) select(restore.id, false, restore.file);
    });
    return () => { live = false; invalidateRequests(); };
  }, [cache, connection, load, user, client, invalidateRequests, select]);

  useEffect(() => {
    if (hidden || !detailId || !file || diffResult.key === diffKey) return;
    let live = true;
    void shelfDiff(file, detailId).then(value => { if (live) setDiffResult({ key: diffKey, value }); })
      .catch((caught: unknown) => { if (live) setDiffResult({ key: diffKey, error: p4DisplayError(caught) }); });
    return () => { live = false; };
  }, [hidden, file, detailId, diffKey, diffResult.key, shelfDiff]);

  function ensureUsers() {
    if (loaded.current.users) return;
    loaded.current.users = true;
    void listUsers().then(value => { if (mounted.current) setUsers(value); }).catch(() => { loaded.current.users = false; });
  }

  function ensureClients() {
    if (!user || loaded.current.clientsFor === user) return;
    loaded.current.clientsFor = user;
    void listClients(user).then(value => { if (mounted.current && loaded.current.clientsFor === user) setClients(value); })
      .catch(() => { if (loaded.current.clientsFor === user) { loaded.current.clientsFor = ""; setClients([]); } });
  }

  return <div className="flex min-h-0 min-w-0 flex-1 flex-col">
    <ResizablePanelGroup {...panels} disabled={hidden} orientation="horizontal" className="min-h-0 min-w-0 flex-1">
      <ResizablePanel id="p4-shelves-list" defaultSize="40%" minSize="28%" maxSize="56%">
        <div className="absolute inset-0 flex min-h-0 flex-col">
          <form className="grid shrink-0 gap-1.5 border-b p-2" onSubmit={event => { event.preventDefault(); if (/^#?[1-9]\d*$/.test(query.trim())) select(query.trim().replace(/^#/, ""), true); }}>
            <div className="grid grid-cols-2 gap-1.5">
              <P4FilterMenu label={t("p4.user")} value={user} emptyLabel={t("p4.allUsers")} pinned={connection?.user ? { label: t("p4.me"), value: connection.user } : undefined} options={withCurrent(users, user || connection?.user || "")} onOpen={ensureUsers} onChange={value => {setUser(value); setClient(""); setClients([]); loaded.current.clientsFor = "";}} />
              <P4FilterMenu label={t("p4.workspace")} value={client} emptyLabel={t("p4.allWorkspaces")} options={withCurrent(clients, client || connection?.client || "")} onOpen={ensureClients} onChange={setClient} />
            </div>
            <div className="flex min-w-0 items-center gap-1">
              <Input aria-label={t("p4.filterChangelists")} placeholder={t("p4.filterChangelists")} value={query} onChange={event => setQuery(event.target.value)} className="h-8 min-w-0 flex-1" />
              <Presets connection={connection} kind="shelves" criteria={{ query, user, client }} apply={preset => {
                setQuery(preset.query);
                setUser(preset.user ?? "");
                setClient(preset.client ?? "");
                setClients([]);
                loaded.current.clientsFor = "";
              }} />
              <HoverTip label={t("p4.refresh")}><Button type="button" size="icon-sm" variant="ghost" aria-label={t("p4.refresh")} disabled={loading} onClick={() => void load(user, client, null)}><RefreshCwIcon /></Button></HoverTip>
              <PreviewToggle panel="p4-shelves-detail" hidden={hidden} onToggle={() => setHidden(!hidden)} />
            </div>
          </form>
          <div className="min-h-0 flex-1 scroll-pt-7 overflow-auto px-1 pb-1">
            <ChangelistColumns view="shelves">
              {changes.map(entry => (
                <ContextMenu key={entry.id}><ContextMenuTrigger asChild>
                <ChangelistRow
                  badge={<ChangeBadge id={entry.id} shelved />}
                  description={entry.description}
                  user={entry.user}
                  aria-pressed={selectedId === entry.id}
                  onClick={() => select(entry.id)}
                  className={cn("min-h-8", selectedId === entry.id && "p4-selected-row")}
                />
                </ContextMenuTrigger><ContextMenuContent>
                  <ContextMenuItem onSelect={() => select(entry.id)}>{t("p4.viewShelf")}</ContextMenuItem>
                  <ChangeItems id={entry.id} description={entry.description} submitted={false} />
                </ContextMenuContent></ContextMenu>
              ))}
            </ChangelistColumns>
            {loading ? <p role="status" className="p-5 text-center text-xs text-muted-foreground">{t("p4.shelves.loading")}</p> : error && !changes.length ? (
              <div role="alert" className="space-y-2 p-3 text-xs text-destructive">
                <p>{error}</p>
                <Button size="sm" variant="outline" onClick={() => void load(user, client, null)}>{t("common.retry")}</Button>
              </div>
            ) : !changes.length ? <p role="status" className="p-5 text-center text-xs text-muted-foreground">{t("p4.shelves.empty")}</p> : null}
            {(needle || user || client) && page?.hasMore && <p role="status" className="px-2 text-xs text-muted-foreground">{t("p4.lists.partial")}</p>}
            {page?.hasMore ? <Button variant="ghost" size="sm" className="w-full" disabled={loading} onClick={() => void load(filter.current.user, filter.current.client, page.scannedThrough)}>{t("p4.shelves.more")}</Button> : null}
          </div>
        </div>
      </ResizablePanel>
      <ResizableHandle hidden={hidden} />
      <ResizablePanel id="p4-shelves-detail" hidden={hidden} defaultSize="60%" minSize="35%">
        <div className="absolute inset-0 flex min-h-0 min-w-0 flex-col">
          {requested ? <p role="status" className="p-6 text-sm text-muted-foreground">{t("p4.shelves.loading")}</p> : detail ? <ResizablePanelGroup orientation="vertical" className="min-h-0 flex-1">
            <ResizablePanel id="p4-shelf-files" defaultSize="32%" minSize="16%">
              <div className="absolute inset-0 flex min-h-0 flex-col">
                <div className="shrink-0 space-y-2 border-b px-3 py-2">
                  <div className="flex items-center gap-2">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
                      <ChangeBadge id={detail.id} shelved />
                      <AuthorName name={detail.user} vcs="perforce" wrap className="w-auto max-w-full" />
                      <span className="max-w-full truncate font-mono text-[11px] text-muted-foreground" title={detail.client}>{detail.client}</span>
                    </div>
                    <Button size="sm" variant="outline" disabled={!detail.files.length} onClick={() => setRestoring(true)}><ArchiveRestoreIcon />{t("p4.shelves.restoreAction")}</Button>
                  </div>
                  <CommitMessage key={detail.id} message={detail.description} className="px-0 py-0" />
                </div>
                <div className="min-h-0 flex-1 overflow-auto">
                  {detail.shelvedStream ? <button type="button" className="flex h-8 w-full items-center gap-2 border-b px-3 text-left text-xs hover:bg-muted/50" onClick={() => setStreamDiff({kind:"shelf", path:detail.shelvedStream!.path, change:detail.id})}>
                    <GitBranchIcon className="size-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{t("p4.streamWork.shelved")}</span>
                    <P4StreamName path={detail.shelvedStream.path} />
                  </button> : null}
                  {detail.files.map(entry => <ContextMenu key={entry.depotPath}><ContextMenuTrigger asChild><button type="button" aria-label={entry.depotPath}
                    onClick={event => event.ctrlKey || event.metaKey ? revealFile(entry.depotPath) : setFile(entry.depotPath)}
                    onDoubleClick={() => void openP4File(connection, { kind: "shelf", path: entry.depotPath, changeId: detail.id })}
                    className={cn("flex h-7 w-full items-center gap-2 px-3 text-left text-xs hover:bg-muted/50", file === entry.depotPath && "bg-muted/60")}>
                    <FileStatusIcon status={p4ActionStatus(entry.action)} />
                    <ShelfFilePath path={entry.depotPath} directory={directory} rev={entry.rev} />
                  </button></ContextMenuTrigger><ContextMenuContent>
                    <FileItems path={entry.depotPath} source={{ kind: "shelf", path: entry.depotPath, changeId: detail.id }}
                      onCompareShelf={comparison.open}
                      onHistory={() => { if (connection) cache?.set(connection, { user, client, query, id: detail.id, file: entry.depotPath }); }} />
                  </ContextMenuContent></ContextMenu>)}
                </div>
              </div>
            </ResizablePanel>
            <ResizableHandle withHandle />
            <ResizablePanel id="p4-shelf-diff" defaultSize="68%" minSize="24%">
              {!hidden && <P4Diff fileSource={file ? {kind:"shelf",path:file,changeId:detail.id} : undefined} diff={diff} error={diffError} onRetry={() => refreshDiff(value => value + 1)} loading={Boolean(diffKey && diffResult.key !== diffKey)} empty={t("p4.noTextDifferences")} />}
            </ResizablePanel>
          </ResizablePanelGroup> : <p className="p-8 text-center text-sm text-muted-foreground">{t("p4.shelves.select")}</p>}
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
    {error && changes.length ? <p role="alert" className="max-h-20 shrink-0 overflow-auto whitespace-pre-wrap border-t px-3 py-2 text-xs text-destructive">{error}</p> : null}
    {detail && restoring ? <RestoreShelfDialog detail={detail} onClose={() => setRestoring(false)} /> : null}
    {comparison.dialog}
    {streamDiff ? <P4StreamDiffDialog target={streamDiff} onClose={() => setStreamDiff(null)} /> : null}
  </div>;
}
