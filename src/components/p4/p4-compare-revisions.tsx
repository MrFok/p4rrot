import { useWorkspaceSelect } from "@/state/workspace-context";
import { toast } from "sonner";
import { openExternalDiff } from "@/lib/diff-tools";
import { errorCode } from "@/lib/native-error";
import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeftIcon, FileDiffIcon, RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTranslation } from "@/i18n";
import { p4DisplayError } from "@/lib/p4-operation-preview";
import { useP4Pick } from "@/state/p4-context";
import type { FileDiff } from "@/types/diff";
import type { P4CompareRequest, P4FileVersion, P4Revision } from "@/types/p4";
import { P4Diff } from "./p4-diff";

export type RevisionPair = { left: P4Revision; right: P4Revision | null };

export function orderedPair(a: P4Revision, b: P4Revision): RevisionPair {
  const older = a.depotPath === b.depotPath ? Number(a.rev) < Number(b.rev) : Number(a.change) < Number(b.change);
  return older ? { left: a, right: b } : { left: b, right: a };
}

function version(item: P4Revision | null): P4FileVersion {
  return item ? { kind: "revision", depotPath: item.depotPath, revision: item.rev } : { kind: "workspace" };
}

function key(item: P4Revision | null) {
  return item ? item.depotPath + "#" + item.rev : "workspace";
}

export function P4CompareRevisions({ path, revisions, initial, loadMore, loading, error, close }: {
  path: string;
  revisions: P4Revision[];
  initial: RevisionPair;
  loadMore?: () => void;
  loading: boolean;
  error: string | null;
  close: () => void;
}) {
  const { t } = useTranslation();
  const { connection } = useP4Pick(["connection"]);
  const tool = useWorkspaceSelect(state => state.prefs.p4DiffTool);
  const [left, setLeft] = useState<P4Revision | null>(initial.left);
  const [right, setRight] = useState(initial.right);
  const choices = [null, ...revisions];
  const label = (item: P4Revision | null) => item ? "#" + item.rev + " · CL " + item.change : t("p4.workspace");
  const request = useMemo(() => ({ path, base: version(left), head: version(right) }), [path, left, right]);
  const { diff, failure, retry } = useComparison(request);

  function picker(selected: P4Revision | null, other: P4Revision | null, select: (value: P4Revision | null) => void, side: string) {
    return <ChoiceSelect className="min-w-0 flex-1" aria-label={side} value={key(selected)}
      options={choices.map(item => ({ value: key(item), label: label(item), disabled: key(other) === key(item) }))}
      onValueChange={value => select(choices.find(item => key(item) === value) ?? null)} />;
  }

  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="flex h-[86vh] flex-col gap-3 sm:max-w-[94vw]">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2"><FileDiffIcon className="size-4" />{t("p4.compareRevisions")}</DialogTitle>
        <DialogDescription className="truncate font-mono text-xs" title={path}>{path}</DialogDescription>
      </DialogHeader>
      <div className="flex items-center gap-2">
        {picker(left, right, setLeft, t("p4.leftRevision"))}
        <Button variant="ghost" size="icon-sm" aria-label={t("p4.swapSides")} onClick={() => { setLeft(right); setRight(left); }}><ArrowRightLeftIcon /></Button>
        {picker(right, left, setRight, t("p4.rightRevision"))}
        {diff?.previewFingerprint && <Button variant="ghost" size="icon-sm" aria-label={t("common.refresh")} title={t("common.refresh")} onClick={retry}><RefreshCwIcon /></Button>}
        {connection && <Button size="sm" variant="outline" disabled={!diff && !failure} onClick={() => {
          void openExternalDiff({ kind: "perforce", connection, source: { kind: "compare", request } }, diff?.previewFingerprint)
            .catch(reason => toast.error(t(errorCode(reason) === "staleReview" ? "common.staleComparison" : "p4.externalDiffFailed")));
        }}><FileDiffIcon />{t(!tool || tool === "p4merge" ? "p4.openP4Merge" : "p4.externalDiff")}</Button>}
        {loadMore && <Button variant="outline" size="sm" disabled={loading} onClick={loadMore}>{t("p4.history.loadMore")}</Button>}
      </div>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-md border">
        {failure ? <div role="alert" className="p-3 text-sm text-destructive">{failure}
          <Button variant="outline" size="xs" className="ml-2" onClick={retry}>{t("common.retry")}</Button>
        </div> : <P4Diff diff={diff} loading={!diff} empty={t("p4.noRevisionToShow")} captions={[label(left), label(right)]}
          fileSource={{ kind: "compare", request }} />}
      </div>
    </DialogContent>
  </Dialog>;
}

function useComparison(request: P4CompareRequest) {
  const { compareFiles } = useP4Pick(["compareFiles"]);
  const ignoreWhitespace = useWorkspaceSelect(state => state.prefs.diffIgnoreWhitespace);
  const [attempt, setAttempt] = useState(0);
  const query = useMemo(() => ({ request, compareFiles, ignoreWhitespace, attempt }), [request, compareFiles, ignoreWhitespace, attempt]);
  const [result, setResult] = useState<{ query: typeof query; diff: FileDiff | null; failure: string }>();
  useEffect(() => {
    let live = true;
    void query.compareFiles(query.request).then(diff => { if (live) setResult({ query, diff, failure: "" }); })
      .catch(reason => { if (live) setResult({ query, diff: null, failure: p4DisplayError(reason) }); });
    return () => { live = false; };
  }, [query]);
  const current = result?.query === query ? result : undefined;
  return { diff: current?.diff ?? null, failure: current?.failure, retry: () => setAttempt(value => value + 1) };
}
