import { useHistoryCache } from "./p4-tree-cache";
import { usePanelGroupLayout } from "@/state/use-panel-group-layout";
import { P4CompareRevisions, orderedPair, type RevisionPair } from "./p4-compare-revisions";
import { ChangeItems, CopyItem, HistoryRowTrigger } from "./p4-menu-items";
import { useCallback, useEffect, useRef, useState } from "react";
import { DownloadIcon, FileDiffIcon, LoaderCircleIcon } from "lucide-react";
import { useTranslation } from "@/i18n";
import { AuthorName, ExactTime } from "@/components/revision-meta";
import { ChangeNumber, SubmittedHistoryMarker } from "@/components/p4/change-badge";
import { P4ChangeFiles } from "@/components/p4/p4-change-files";
import { P4Diff } from "@/components/p4/p4-diff";
import { P4GetRevisionDialog, type P4RevisionTarget } from "@/components/p4/p4-get-revision-dialog";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from "@/components/ui/context-menu";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { HistorySkeleton } from "@/components/skeletons";
import { changeSummary } from "@/lib/p4";
import { p4DisplayError } from "@/lib/p4-operation-preview";
import { useWindowedRows } from "@/lib/use-windowed-rows";
import { useP4Pick } from "@/state/p4-context";
import { useWorkspaceSelect } from "@/state/workspace-context";
import type { P4Changelist, P4File, P4HistoryCursor, P4Revision } from "@/types/p4";
import type { FileDiff } from "@/types/diff";

export function P4FileHistory({ path }: { path: string }) {
  return <FileRevisions key={path} path={path} />;
}

function FileRevisions({ path }: { path: string }) {
  const panels = usePanelGroupLayout("p4FileHistory");
  const { t } = useTranslation();
  const cache = useHistoryCache()?.revisions;
  const { connection, filelog, revisionDiff, describeSubmitted } = useP4Pick(["connection", "filelog", "revisionDiff", "describeSubmitted"]);
  const [revisions, setRevisions] = useState<P4Revision[] | null>(null);
  const [next, setNext] = useState<P4HistoryCursor | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<P4Revision | null>(null);
  const [detail, setDetail] = useState<P4Changelist | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const [loadedDiff, setLoadedDiff] = useState<{ key: string; diff: FileDiff | null; error?: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pair, setPair] = useState<RevisionPair | null>(null);
  function compare(revision: P4Revision) {
    const index = revisions?.indexOf(revision) ?? -1;
    const older = revisions?.[index + 1];
    setPair(older ? orderedPair(older, revision) : { left: revision, right: null });
  }
  const [revisionTarget, setRevisionTarget] = useState<P4RevisionTarget | null>(null);
  const mounted = useRef(false);
  const loadingRef = useRef(false);
  const detailToken = useRef(0);
  const { viewportRef, start, end, before, after } = useWindowedRows(revisions?.length ?? 0, 32);

  const showRevision = useCallback(async (revision: P4Revision) => {
    if (connection && cache) {
      const selections = cache.get(connection) ?? new Map<string, P4Revision>();
      selections.set(path, revision);
      cache.set(connection, selections);
    }
    const token = ++detailToken.current;
    setSelected(revision); setPicked(revision.depotPath); setDetail(null); setDetailError(null); setDetailLoading(true);
    try {
      const value = await describeSubmitted(revision.change);
      if (mounted.current && token === detailToken.current) setDetail(value);
    } catch (caught) { if (mounted.current && token === detailToken.current) setDetailError(p4DisplayError(caught)); }
    finally { if (mounted.current && token === detailToken.current) setDetailLoading(false); }
  }, [cache, connection, describeSubmitted, path]);

  const load = useCallback(async (cursor: P4HistoryCursor | null) => {
    if (!mounted.current || loadingRef.current) return;
    loadingRef.current = true; setLoading(true); setError(null);
    try {
      const page = await filelog(path, cursor);
      if (!mounted.current) return;
      setRevisions((current) => cursor && current ? [...current, ...page.revisions.filter((revision) => !current.some((old) => old.rev === revision.rev && old.depotPath === revision.depotPath))] : page.revisions);
      setNext(page.next);
      if (!cursor && page.revisions[0]) {
        const saved = connection && cache?.get(connection)?.get(path);
        const match = page.revisions.find(item => item.depotPath === saved?.depotPath && item.rev === saved.rev && item.change === saved.change);
        void showRevision(match ?? (page.next && saved ? saved : page.revisions[0]));
      }
    } catch (caught) { if (mounted.current) setError(p4DisplayError(caught)); }
    finally { loadingRef.current = false; if (mounted.current) setLoading(false); }
  }, [cache, connection, filelog, path, showRevision]);

  useEffect(() => {
    mounted.current = true;
    void Promise.resolve().then(() => { if (mounted.current) void load(null); });
    return () => { mounted.current = false; };
  }, [load]);

  const focusDetail = detail?.files.find(file => file.depotPath === selected?.depotPath);
  const focus: P4File | null = selected ? { depotPath: selected.depotPath, localPath: focusDetail?.localPath ?? "", rev: selected.rev, action: selected.action, shelved: false, binary: focusDetail?.binary ?? false, status: focusDetail?.status ?? "", detail: focusDetail?.detail ?? "" } : null;
  const files = focus ? [focus, ...(detail?.files.filter(file => file.depotPath !== focus.depotPath) ?? [])] : [];
  const change: P4Changelist | null = selected ? { ...(detail ?? { id: selected.change, user: selected.user, client: "", status: "submitted", description: selected.description, time: selected.time, shelved: false }), files } : null;
  const file = files.find(item => item.depotPath === picked) ?? focus;
  const diffPath = file?.depotPath ?? "", diffRev = file?.rev ?? "";
  const ignoreWhitespace = useWorkspaceSelect(state => state.prefs.diffIgnoreWhitespace);
  const diffKey = diffPath && diffRev ? `${diffPath}\0${diffRev}\0${ignoreWhitespace}` : "";
  const currentDiff = loadedDiff?.key === diffKey ? loadedDiff : null;
  const diff = currentDiff?.diff ?? null;
  const diffLoading = Boolean(diffKey && !currentDiff);

  useEffect(() => {
    if (!diffPath || !diffRev) return;
    let live = true;
    void revisionDiff(diffPath, diffRev)
      .then(value => { if (live) setLoadedDiff({ key: diffKey, diff: value }); })
      .catch((caught: unknown) => { if (live) setLoadedDiff({ key: diffKey, diff: null, error: p4DisplayError(caught) }); });
    return () => { live = false; };
  }, [diffKey, diffPath, diffRev, revisionDiff, attempt]);

  if (!selected) {
    if (loading) return <div className="relative min-h-0 flex-1"><HistorySkeleton fill label={t("p4.loadingHistory")} /></div>;
    if (error) return <div role="alert" className="p-3 text-xs text-destructive">
      <p className="break-words">{error}</p>
      <Button variant="outline" size="xs" className="mt-2" onClick={() => void load(null)}>{t("common.retry")}</Button>
    </div>;
    return <p role="status" className="p-3 text-xs text-muted-foreground">{t("p4.history.empty")}</p>;
  }

  return <><ResizablePanelGroup {...panels} orientation="vertical" className="min-h-0 min-w-0 flex-1">
    <ResizablePanel id="p4-file-history" defaultSize="48%" minSize="22%" maxSize="75%">
      <div className="absolute inset-0 flex min-h-0 flex-col">
        <div className="flex h-8 shrink-0 items-center gap-2 border-b px-3 text-xs text-muted-foreground"><span>{t("p4.history.revisions")}</span><span className="tabular-nums">{revisions?.length ?? 0}</span>
          <Button size="xs" variant="ghost" className="ml-auto" onClick={() => compare(selected)}><FileDiffIcon />{t("p4.compareRevisions")}</Button>
        </div>
        <div ref={viewportRef} className="min-h-0 flex-1 overflow-auto p-1" onScroll={(event) => { const node = event.currentTarget; if (next && !error && node.scrollTop + node.clientHeight >= node.scrollHeight - 100) void load(next); }}>
            <div aria-hidden style={{ height: before }} />
            {revisions?.slice(start, end).map((revision, index) => <ContextMenu key={`${revision.depotPath}#${revision.rev}`}>
              <HistoryRowTrigger description={revision.description} path={revision.depotPath + "#" + revision.rev}>
                <button type="button" aria-pressed={selected.rev === revision.rev && selected.depotPath === revision.depotPath}
                  className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left hover:bg-muted/70 aria-pressed:bg-muted"
                  onClick={event => {
                    if ((event.ctrlKey || event.metaKey) && selected !== revision) setPair(orderedPair(selected, revision));
                    else void showRevision(revision);
                  }}>
                  <SubmittedHistoryMarker before={start + index > 0} after={start + index < revisions.length - 1 || !!next} />
                  <span className="w-10 shrink-0 font-mono text-xs">#{revision.rev}</span>
                  <ChangeNumber id={revision.change} />
                  <span className="min-w-0 flex-1 truncate text-xs">{changeSummary(revision.description) || t("p4.noDescription")}</span>
                  <AuthorName vcs="perforce" name={revision.user} />
                  <ExactTime time={revision.time} />
                </button>
              </HistoryRowTrigger>
              <ContextMenuContent>
                <ContextMenuItem onSelect={() => compare(revision)}><FileDiffIcon />{t("p4.compareRevisions")}</ContextMenuItem>
                {revision !== selected && <ContextMenuItem onSelect={() => setPair(orderedPair(selected, revision))}>
                  <FileDiffIcon />{t("p4.diffSelected", { revision: selected.rev })}</ContextMenuItem>}
                <ContextMenuItem onSelect={() => setPair({ left: revision, right: null })}><FileDiffIcon />{t("p4.diffWorkspace")}</ContextMenuItem>
                <ContextMenuItem onClick={() => setRevisionTarget({path:revision.depotPath,recursive:false,revision:revision.rev})}><DownloadIcon />{t("p4.getRevision")}</ContextMenuItem>
                <ContextMenuSeparator />
                <ChangeItems id={revision.change} description={revision.description} />
                <CopyItem value={revision.depotPath + "#" + revision.rev} label={t("p4.copyRevision")} />
              </ContextMenuContent></ContextMenu>)}
            <div aria-hidden style={{ height: after }} />
          {error ? <p role="alert" className="break-words p-2 text-xs text-destructive">{error}</p> : null}
          {next || error ? <Button variant="ghost" size="sm" className="w-full" disabled={loading} onClick={() => void load(revisions ? next : null)}>{loading ? <LoaderCircleIcon className="animate-spin" /> : null}{t(error ? "common.retry" : "p4.history.loadMore")}</Button> : null}
        </div>
      </div>
    </ResizablePanel>
    <ResizableHandle withHandle />
    <ResizablePanel id="p4-file-detail" defaultSize="52%" minSize="25%">
      <ResizablePanelGroup orientation="horizontal" className="min-h-0 min-w-0">
        <ResizablePanel id="p4-file-change-files" defaultSize="34%" minSize="20%" maxSize="55%">
          <div className="absolute inset-0 flex min-h-0 flex-col">
            {detailError ? <div role="alert" className="flex shrink-0 items-center gap-2 border-b px-3 py-2 text-xs text-destructive"><span className="min-w-0 flex-1 break-words">{detailError}</span><Button size="xs" variant="outline" onClick={() => { if (selected) void showRevision(selected); }}>{t("common.retry")}</Button></div> : null}
            <div className="relative min-h-0 flex-1"><P4ChangeFiles detail={change} file={file?.depotPath ?? null} loading={detailLoading} binaryPath={diff?.binary ? diff.path : undefined} onSelect={setPicked} /></div>
          </div>
        </ResizablePanel>
        <ResizableHandle />
        <ResizablePanel id="p4-file-diff" defaultSize="66%" minSize="30%">
          <div className="absolute inset-0 flex min-h-0 flex-col">
            <div className="relative flex min-h-0 flex-1 flex-col">
              {currentDiff?.error ? <div role="alert" className="p-3 text-xs text-destructive"><p>{currentDiff.error}</p><Button size="xs" variant="outline" className="mt-2" onClick={() => {setLoadedDiff(null);setAttempt(value => value + 1);}}>{t("common.retry")}</Button></div> : <P4Diff changeId={change?.id} revisionAction={file?.action} diff={diff} loading={diffLoading} empty={t("p4.noTextDifferences")} fileSource={file ? {kind:"revision",path:file.depotPath,revision:file.rev} : undefined} />}
            </div>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
    </ResizablePanel>
  </ResizablePanelGroup>
  {pair && revisions && <P4CompareRevisions path={path} revisions={revisions} initial={pair} close={() => setPair(null)}
    loading={loading} error={error} loadMore={next ? () => void load(next) : undefined} />}
  {revisionTarget ? <P4GetRevisionDialog target={revisionTarget} onClose={() => setRevisionTarget(null)} /> : null}</>;
}
