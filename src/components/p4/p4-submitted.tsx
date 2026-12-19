import { useWorkspaceSelect } from "@/state/workspace-context";
import { p4Api } from "@/lib/p4";
import { prefetchVisible } from "@/lib/p4-preview-cache";
import { useHistoryCache } from "./p4-tree-cache";
import { PreviewToggle } from "./p4-preview-controls";
import { usePreviewHidden } from "./use-preview-hidden";
import { usePanelGroupLayout } from "@/state/use-panel-group-layout";
import { ChangeItems, HistoryRowTrigger } from "./p4-menu-items";
import { P4FilterMenu as FilterMenu, withCurrent } from "@/components/p4/p4-filter-menu";
import { P4StreamDiffDialog } from "@/components/p4/p4-stream-work";
import type { P4StreamDiffRequest } from "@/types/p4-stream-specs";
import { t, useTranslation } from "@/i18n";
import { useCallback, useLayoutEffect, useEffect, useMemo, useRef, useState, type UIEvent } from "react";
import { DownloadIcon, HistoryIcon } from "lucide-react";
import { ChangelistColumns, ChangelistRow } from "./changelist-columns";
import { ChangeNumber, SubmittedHistoryMarker } from "@/components/p4/change-badge";
import { P4ChangeFiles } from "@/components/p4/p4-change-files";
import { openP4File } from "@/lib/p4-open-file";
import { SubmittedOverview } from "./p4-submitted-overview";
import { P4Diff } from "@/components/p4/p4-diff";
import { P4GetRevisionDialog, type P4RevisionTarget } from "@/components/p4/p4-get-revision-dialog";
import { HistorySkeleton } from "@/components/skeletons";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
} from "@/components/ui/context-menu";
import { Presets } from "./workspace-lists";
import { Input } from "@/components/ui/input";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { p4DisplayError } from "@/lib/p4-operation-preview";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { type useP4, useP4Pick } from "@/state/p4-context";
import type { FileDiff } from "@/types/diff";
import type { P4Changelist } from "@/types/p4";

interface SubmittedSearch {
  exact?: boolean;
  query: string;
  user: string;
  client: string;
  changes: P4Changelist[];
  hasMore: boolean;
  scannedThrough: number | null;
}

type PickedFile = { change: P4Changelist; scope: string; path: string };
type LoadedDiff = { picked: PickedFile; read: ReturnType<typeof useP4>["revisionDiff"]; diff?: FileDiff | null; error?: string };

export interface SubmittedSnapshot {
  query: string;
  deferred: { id: string; previous: string | null } | null;
  picked: PickedFile | null;
  search: SubmittedSearch | null;
  loadedDiff: LoadedDiff | null;
  autoLoads: { key: string; count: number };
}

export type SubmittedHistoryModel = Partial<Pick<ReturnType<typeof useP4>, "submittedError" | "submittedDetailError">> & Pick<ReturnType<typeof useP4>, "submitted" | "submittedHasMore" | "submittedUser" | "submittedClient" | "selectedSubmitted" | "submittedDetail" | "submittedLoading" | "loadSubmitted" | "selectSubmitted" | "setSubmittedFilter" | "searchSubmitted">;

export function P4Submitted({jump, onJumpHandled, history, historyScope, layout = "columns"}: {jump?: P4Changelist; onJumpHandled?: () => void; history?: SubmittedHistoryModel; historyScope?: string; layout?: "columns" | "stacked"} = {}) {
  const panels = usePanelGroupLayout("p4Submitted");
  const details = usePanelGroupLayout("p4SubmittedDetails");
  const stacked = layout === "stacked";
  useTranslation();
  const context = useP4Pick([
    "busy", "connection", "getRevision", "listClients", "listUsers",
    "loadSubmitted", "revisionDiff", "searchSubmitted", "selectSubmitted", "selectedSubmitted",
    "setSubmittedFilter", "submitted", "submittedClient", "submittedDetail", "submittedHasMore",
    "submittedError", "submittedDetailError", "submittedLoading", "submittedUser",
  ]);
  const p4 = history ? {...context, submittedError: null, submittedDetailError: null, ...history} : context;
  const [streamDiff, setStreamDiff] = useState<P4StreamDiffRequest | null>(null);
  const cache = useHistoryCache()?.submitted;
  const connection = p4.connection;
  const [previewHidden, setPreviewHidden] = usePreviewHidden(connection, "submitted");
  const hidden = !stacked && previewHidden;
  const [saved] = useState(() => !history && connection ? cache?.get(connection) : undefined);
  const [deferred, setDeferred] = useState(saved?.deferred ?? null);
  const [query, setQuery] = useState(saved?.query ?? "");
  const [picked, setPicked] = useState(saved?.picked ?? null);
  const [users, setUsers] = useState<string[]>([]);
  const [clients, setClients] = useState<string[]>([]);
  const [search, setSearch] = useState<SubmittedSearch | null>(saved?.search ?? null);
  const [searching, setSearching] = useState(false);
  const [revisionTarget, setRevisionTarget] = useState<P4RevisionTarget | null>(null);
  const scope = JSON.stringify([connection, historyScope]);
  const needle = query.trim().toLowerCase();
  const localMatches = useMemo(() => {
    if (!needle) return p4.submitted;
    return p4.submitted.filter((change) => changeMatches(change, needle));
  }, [needle, p4.submitted]);
  const remoteReady =
    needle.length > 0 &&
    search?.query === needle &&
    search.user === p4.submittedUser &&
    search.client === p4.submittedClient;
  const changes = useMemo(() => {
    if (!needle || !remoteReady || !search) return localMatches;
    return search.exact ? search.changes : mergeById(search.changes, localMatches);
  }, [localMatches, needle, remoteReady, search]);
  const hasMore = needle ? Boolean(remoteReady && search?.hasMore) : p4.submittedHasMore;
  const [appliedFilter, setAppliedFilter] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const paging = useRef(false);
  const selectSubmitted = p4.selectSubmitted;
  if (deferred && (stacked || deferred.previous !== p4.selectedSubmitted)) setDeferred(null);
  const selectedSubmitted = deferred?.id ?? p4.selectedSubmitted;
  const detail = p4.submittedDetail?.id === selectedSubmitted ? p4.submittedDetail : null;
  const submitted = p4.submitted;
  const submittedLoading = p4.submittedLoading;
  const selectedRow = changes.find(change => change.id === selectedSubmitted)
    ?? submitted.find(change => change.id === selectedSubmitted) ?? null;
  const meta = detail ?? selectedRow;
  const fileIndex = picked && picked.scope === scope && picked.change === detail
    ? detail.files.findIndex(item => item.depotPath === picked.path) : -1;
  const fileItem = detail?.files[fileIndex];
  const file = fileItem?.depotPath ?? null;
  function pickFile(path: string) {
    if (detail) setPicked({ change: detail, scope, path });
  }
  const [loadedDiff, setLoadedDiff] = useState<LoadedDiff | null>(saved?.loadedDiff ?? null);
  const revisionDiff = p4.revisionDiff;
  const whitespace = useWorkspaceSelect(state => state.prefs.diffIgnoreWhitespace);
  const onVisible = useCallback((rows: P4Changelist["files"]) => {
    if (connection && !hidden && file && detail?.status === "submitted") {
      prefetchVisible(rows, file, (path, rev) => p4Api.revisionDiff(connection, path, rev, whitespace));
    }
  }, [connection, hidden, file, detail, whitespace]);
  if (picked && !fileItem) setPicked(null);
  const current = fileItem && loadedDiff?.picked === picked && loadedDiff.read === revisionDiff ? loadedDiff : null;
  const diff = current?.diff ?? null;
  const loadSubmitted = p4.loadSubmitted;
  const listUsers = p4.listUsers;
  const listClients = p4.listClients;
  const [appliedJump, setAppliedJump] = useState<P4Changelist>();
  if (appliedJump !== jump) {
    setAppliedJump(jump);
    if (jump) {
      setDeferred(null);
      setQuery(jump.id);
      setPicked(null);
      setSearching(false);
      setSearch({
        query: jump.id, exact: true, user: p4.submittedUser, client: p4.submittedClient,
        changes: [jump], hasMore: false, scannedThrough: null,
      });
    }
  }
  useLayoutEffect(() => {
    if (jump) onJumpHandled?.();
  }, [jump, onJumpHandled]);

  const currentUser = connection?.user ?? "";
  const loaded = useRef({ scope: "", users: false, clientsFor: "" });

  useEffect(() => {
    if (history) return;
    if (!connection || loaded.current.scope === scope) return;
    loaded.current = { scope, users: false, clientsFor: "" };
    if (!saved) void loadSubmitted(false);
  }, [connection, history, loadSubmitted, saved, scope]);

  useEffect(() => {
    if (!hidden && deferred) void selectSubmitted(deferred.id);
  }, [hidden, deferred, selectSubmitted]);

  useEffect(() => {
    if (appliedFilter || hidden || selectedSubmitted || submittedLoading || submitted.length === 0) return;
    void selectSubmitted(submitted[0].id);
  }, [appliedFilter, hidden, selectSubmitted, selectedSubmitted, submitted, submittedLoading]);

  useEffect(() => {
    if (hidden || !picked || !fileItem?.rev || current) return;
    let live = true;
    void revisionDiff(fileItem.depotPath, fileItem.rev)
      .then((next) => {
        if (live) setLoadedDiff({ picked, read: revisionDiff, diff: next });
      })
      .catch((caught) => {
        if (!live) return;
        setLoadedDiff({ picked, read: revisionDiff, error: p4DisplayError(caught) });
      });
    return () => {
      live = false;
    };
  }, [hidden, picked, fileItem, current, revisionDiff]);

  function ensureUsers() {
    if (!connection || loaded.current.users) return;
    loaded.current.users = true;
    void listUsers()
      .then(setUsers)
      .catch(() => {
        loaded.current.users = false;
      });
  }

  function ensureClients(user: string) {
    if (!connection || !user || loaded.current.clientsFor === user) return;
    loaded.current.clientsFor = user;
    void listClients(user)
      .then(setClients)
      .catch(() => {
        loaded.current.clientsFor = "";
        setClients([]);
      });
  }

  const searchSubmitted = p4.searchSubmitted;
  const submittedUser = p4.submittedUser;
  const submittedClient = p4.submittedClient;

  useEffect(() => {
    if (!connection || !needle || remoteReady) return;
    let live = true;
    const timer = window.setTimeout(() => {
      setSearching(true);
      void searchSubmitted(needle, null, 40, 500)
        .then((page) => {
          if (!live || !page) return;
          setSearch({
            query: needle,
            user: submittedUser,
            client: submittedClient,
            changes: page.changes,
            hasMore: page.hasMore,
            scannedThrough: page.scannedThrough,
          });
        })
        .finally(() => {
          if (live) setSearching(false);
        });
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [connection, needle, remoteReady, searchSubmitted, submittedClient, submittedUser]);

  async function loadMore() {
    if (paging.current) return;
    if (needle) {
      if (!remoteReady || !search?.hasMore || search.scannedThrough == null || searching) return;
      paging.current = true;
      setSearching(true);
      try {
        let cursor: number | null = search.scannedThrough;
        let more = true;
        let accumulated = search.changes;
        let rounds = 0;
        while (more && cursor != null && rounds < 6) {
          rounds += 1;
          const page = await searchSubmitted(needle, cursor, 40, 400);
          if (!page) {
            more = false;
            break;
          }
          const beforeCount = accumulated.length;
          accumulated = appendChanges(accumulated, page.changes);
          more = page.hasMore;
          cursor = page.scannedThrough;
          if (accumulated.length > beforeCount) break;
        }
        setSearch((current) => {
          if (!current || current.query !== needle || current.user !== submittedUser || current.client !== submittedClient) {
            return current;
          }
          return { ...current, changes: accumulated, hasMore: more, scannedThrough: cursor };
        });
      } finally {
        paging.current = false;
        setSearching(false);
      }
      return;
    }
    if (!p4.submittedHasMore || p4.submittedLoading) return;
    paging.current = true;
    try {
      await loadSubmitted(p4.submitted.length > 0);
    } finally {
      paging.current = false;
    }
  }

  const loadMoreRef = useRef(loadMore);
  const autoLoads = useRef(saved?.autoLoads ?? { key: "", count: 0 });
  useLayoutEffect(() => {
    if (!history && connection) {
      cache?.set(connection, { query, deferred, picked, search, loadedDiff, autoLoads: autoLoads.current });
    }
  }, [cache, connection, deferred, history, loadedDiff, picked, query, search]);
  useEffect(() => {
    loadMoreRef.current = loadMore;
  });

  useEffect(() => {
    const node = listRef.current;
    if (!node || !hasMore || searching || p4.submittedLoading) return;
    if (!needle && changes.length === 0) return;
    if (node.scrollHeight > node.clientHeight + 48) return;
    const key = `${needle}\n${submittedUser}\n${submittedClient}`;
    if (autoLoads.current.key !== key) autoLoads.current = { key, count: 0 };
    if (autoLoads.current.count >= 4) return;
    autoLoads.current.count += 1;
    void loadMoreRef.current();
  }, [changes.length, hasMore, needle, p4.submittedLoading, search?.scannedThrough, searching, submittedClient, submittedUser]);

  function onScroll(event: UIEvent<HTMLDivElement>) {
    const node = event.currentTarget;
    if (node.scrollHeight - node.scrollTop - node.clientHeight > 240) return;
    void loadMoreRef.current();
  }

  const describing = Boolean(selectedSubmitted) && !detail && submittedLoading;
  const listBusy = needle ? searching : submittedLoading && !describing;

  return (
    <ResizablePanelGroup {...panels} disabled={hidden} orientation={stacked ? "vertical" : "horizontal"} className="min-h-0 min-w-0 flex-1">
      <ResizablePanel id="p4-submitted-list" defaultSize={stacked ? "48%" : "40%"} minSize={stacked ? "22%" : "28%"} maxSize={stacked ? "75%" : "56%"}>
        <div className="absolute inset-0 flex min-h-0 flex-col">
          <div className={cn("grid shrink-0 gap-1.5 border-b p-2", stacked && "grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,2fr)]")}>
            <div className={stacked ? "contents" : "grid grid-cols-2 gap-1.5"}>
              <FilterMenu
                label={t("p4.user")}
                value={p4.submittedUser}
                emptyLabel={t("p4.allUsers")}
                pinned={currentUser ? { label: t("p4.me"), value: currentUser } : undefined}
                options={withCurrent(users, p4.submittedUser || currentUser)}
                onOpen={ensureUsers}
                onChange={(user) => {
                  setAppliedFilter(false);
                  const client = user && user === p4.submittedUser ? p4.submittedClient : "";
                  setDeferred(null);
                  p4.setSubmittedFilter(user, client);
                  if (user) ensureClients(user);
                  else setClients([]);
                }}
              />
              <FilterMenu
                label={t("p4.workspace")}
                value={p4.submittedClient}
                emptyLabel={t("p4.allWorkspaces")}
                options={withCurrent(
                  p4.submittedUser ? clients : [],
                  p4.submittedClient || connection?.client || "",
                )}
                onOpen={() => ensureClients(p4.submittedUser)}
                onChange={(client) => {
                  setAppliedFilter(false);
                  setDeferred(null);
                  p4.setSubmittedFilter(p4.submittedUser, client);
                }}
              />
            </div>
            <div className="flex min-w-0 items-center gap-1">
              <Input
                value={query}
                onChange={(event) => { setAppliedFilter(false); setQuery(event.target.value); }}
                placeholder={t("p4.filterChangelists")}
                className="h-8 min-w-0 flex-1"
              />
              {!history && <Presets connection={connection} kind="submitted"
                criteria={{ query, user: p4.submittedUser, client: p4.submittedClient }}
                apply={preset => {
                  setDeferred(null);
                  setSearching(false);
                  setAppliedFilter(true);
                  setSearch(null);
                  setQuery(preset.query);
                  if (preset.user !== p4.submittedUser || preset.client !== p4.submittedClient)
                    p4.setSubmittedFilter(preset.user ?? "", preset.client ?? "");
                }} />}
              {!stacked && <PreviewToggle panel="p4-submitted-main" hidden={hidden} onToggle={() => setPreviewHidden(!hidden)} />}
            </div>
          </div>
          {((needle && !remoteReady) || ((needle || appliedFilter) && hasMore)) && <p role="status" className="px-3 text-xs text-muted-foreground">{t("p4.lists.partial")}</p>}
          <div ref={listRef} className="relative min-h-0 flex-1 scroll-pt-7 overflow-auto px-1 pb-1" onScroll={onScroll}>
            <ChangelistColumns view="submitted">
            {changes.length === 0 ? (
              listBusy ? (
                <HistorySkeleton fill label={needle ? t("p4.searchingChangelists") : t("p4.loadingChangelists")} />
              ) : !needle && p4.submittedError ? (
                <div role="alert" className="space-y-2 p-4 text-sm text-destructive">
                  <p>{p4.submittedError}</p>
                  <Button size="sm" variant="outline" onClick={() => void loadSubmitted(false)}>{t("common.retry")}</Button>
                </div>
              ) : (
                <p className="p-4 text-sm text-muted-foreground">
                  {needle ? t("p4.noMatchingChangelists") : t("p4.noChangelists")}
                </p>
              )
            ) : (
              <>
                {changes.map((change, index) => {
                  const active = change.id === selectedSubmitted;
                  return (
                    <ContextMenu key={change.id}>
                      <HistoryRowTrigger description={change.description}>
                        <ChangelistRow
                          badge={<>
                            <SubmittedHistoryMarker before={index > 0} after={index < changes.length - 1 || hasMore} className="-my-1.5" />
                            <ChangeNumber id={change.id} />
                          </>}
                          user={change.user}
                          description={change.description}
                          time={change.time}
                          className={active ? "p4-selected-row" : undefined}
                          aria-current={active || undefined}
                          onClick={() => {
                            setPicked(null);
                            if (hidden) {
                              setDeferred(change.id === p4.selectedSubmitted ? null : { id: change.id, previous: p4.selectedSubmitted });
                            } else {
                              setDeferred(null);
                              void selectSubmitted(change.id);
                            }
                          }}
                        />
                      </HistoryRowTrigger>
                      <ContextMenuContent className="min-w-44">
                        <ChangeItems id={change.id} description={change.description} />
                        <ContextMenuItem disabled={p4.busy} onSelect={() => {
                          void p4.getRevision({
                            paths: [],
                            ...(historyScope ? {targets:[{path:historyScope,recursive:true}]} : {changeId:change.id}),
                            mode: "latest",
                            value: "",
                            force: false,
                            safe: false,
                            changelistFilesOnly: false,
                            removeNotInLabel: false,
                            preview: false,
                          }).catch(() => { /* The operation reports errors. */ });
                        }}>
                          <DownloadIcon />{t("p4.getLatest")}
                        </ContextMenuItem>
                        <ContextMenuItem disabled={p4.busy} onSelect={() => setRevisionTarget(historyScope ? {path:historyScope,recursive:true,changelist:change.id} : {changeId:change.id,revision:change.id})}><HistoryIcon />{t("p4.getRevision")}</ContextMenuItem>
                      </ContextMenuContent>
                    </ContextMenu>
                  );
                })}
                {listBusy ? (
                  <p className="px-2 py-2 text-center text-xs text-muted-foreground">
                    {needle ? t("p4.searchingOlderChangelists") : t("p4.loading")}
                  </p>
                ) : null}
              </>
            )}
            </ChangelistColumns>
          </div>
        </div>
        {streamDiff ? <P4StreamDiffDialog target={streamDiff} onClose={() => setStreamDiff(null)} /> : null}

        {revisionTarget ? <P4GetRevisionDialog target={revisionTarget} onClose={() => setRevisionTarget(null)} /> : null}
      </ResizablePanel>
      <ResizableHandle hidden={hidden} />
      <ResizablePanel id="p4-submitted-main" hidden={hidden} defaultSize={stacked ? "52%" : "60%"} minSize={stacked ? "25%" : "36%"}>
        {selectedSubmitted && !detail && !submittedLoading && !deferred && p4.submittedDetailError ? (
          <div role="alert" className="space-y-2 p-4 text-sm text-destructive">
            <p>{p4.submittedDetailError}</p>
            <Button size="sm" variant="outline" onClick={() => void selectSubmitted(selectedSubmitted)}>{t("common.retry")}</Button>
          </div>
        ) : <ResizablePanelGroup {...details} orientation={stacked ? "horizontal" : "vertical"} className="min-h-0 min-w-0">
          <ResizablePanel id="p4-submitted-files" defaultSize={stacked ? "34%" : "32%"} minSize={stacked ? "20%" : "88px"} maxSize={stacked ? "55%" : undefined}>
            <P4ChangeFiles onVisible={onVisible} key={selectedSubmitted} detail={detail} file={file} loading={Boolean(selectedSubmitted && !detail)}
              onOpen={(path, revision) => void openP4File(connection, { kind: "revision", path, revision })}
              binaryPath={diff?.binary ? diff.path : undefined} onSelect={pickFile} onOverview={() => setPicked(null)}
              onStream={detail?.stream ? () => setStreamDiff({kind:"submitted", path:detail.stream!.path, change:detail.id}) : undefined} />
          </ResizablePanel>
          <ResizableHandle withHandle />
          <ResizablePanel id="p4-submitted-diff" defaultSize={stacked ? "66%" : "68%"} minSize={stacked ? "30%" : "24%"}>
            {hidden ? null : detail && fileItem ? <P4Diff
              changeId={detail.id}
              revisionAction={fileItem.action}
              onPrevFile={fileIndex > 0 ? () => pickFile(detail.files[fileIndex - 1].depotPath) : undefined}
              onNextFile={fileIndex + 1 < detail.files.length ? () => pickFile(detail.files[fileIndex + 1].depotPath) : undefined}
              fileSource={{kind:"revision",path:fileItem.depotPath,revision:fileItem.rev}}
              diff={diff}
              error={current?.error}
              onRetry={() => pickFile(fileItem.depotPath)}
              loading={Boolean(fileItem.rev && !current)}
              empty={t("p4.noDifferencesInThisFile")}
            /> : <SubmittedOverview key={JSON.stringify([scope, selectedSubmitted])} change={meta} connection={connection} />}
          </ResizablePanel>
        </ResizablePanelGroup>}
      </ResizablePanel>
    </ResizablePanelGroup>

  );
}

function changeMatches(change: P4Changelist, needle: string) {
  return (
    change.id.includes(needle) ||
    change.user.toLowerCase().includes(needle) ||
    change.description.toLowerCase().includes(needle)
  );
}

function mergeById(remote: P4Changelist[], local: P4Changelist[]) {
  const byId = new Map<string, P4Changelist>();
  for (const change of remote) byId.set(change.id, change);
  for (const change of local) {
    if (!byId.has(change.id)) byId.set(change.id, change);
  }
  return [...byId.values()].sort((left, right) => Number(right.id) - Number(left.id));
}

function appendChanges(current: P4Changelist[], next: P4Changelist[]) {
  const seen = new Set(current.map((change) => change.id));
  return [...current, ...next.filter((change) => !seen.has(change.id))];
}
