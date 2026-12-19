import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeftIcon, FileDiffIcon, RefreshCwIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTranslation } from "@/i18n";
import { p4Api } from "@/lib/p4";
import { p4ComparisonDiff } from "@/lib/p4-comparison";
import { p4DisplayError } from "@/lib/p4-operation-preview";
import { useWorkspaceSelect } from "@/state/workspace-context";
import type { P4Connection, P4FileSource, P4ShelfComparison } from "@/types/p4";
import { P4Diff } from "./p4-diff";
import { DiffLabels } from "./p4-diff-labels";

type Shelf = Extract<P4FileSource, { kind: "shelf" }>;
type Target = { connection: P4Connection; source: Shelf };

export function useShelfComparison(connection: P4Connection | null) {
  const [target, setTarget] = useState<Target>();
  return {
    open: (source: Shelf) => { if (connection) setTarget({ connection, source }); },
    dialog: target && target.connection === connection
      ? <CompareShelf key={JSON.stringify(target.source)} {...target} close={() => setTarget(undefined)} />
      : null,
  };
}

function CompareShelf({ connection, source: { path, changeId }, close }: Target & { close: () => void }) {
  const { t } = useTranslation();
  const ignoreWhitespace = useWorkspaceSelect(state => state.prefs.diffIgnoreWhitespace);
  const [swapped, setSwapped] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ preview?: P4ShelfComparison; error?: string }>();
  useEffect(() => {
    let live = true;
    void p4Api.compareShelf(connection, path, changeId).then(preview => {
      if (live) setResult({ preview });
    }).catch(reason => { if (live) setResult({ error: p4DisplayError(reason) }); });
    return () => { live = false; };
  }, [connection, path, changeId, attempt]);

  const refresh = () => {
    setResult(undefined);
    setAttempt(value => value + 1);
  };
  const preview = result?.preview;
  const { diff, error } = useMemo(() => {
    if (!preview) return { diff: null };
    if (preview.binary) return { diff: { path, binary: true, oldPath: null, truncated: false, lines: [] } };
    const { shelf, workspace } = preview;
    try {
      return { diff: p4ComparisonDiff({
        kind: "text", path,
        before: (swapped ? workspace : shelf) ?? "",
        after: (swapped ? shelf : workspace) ?? "",
      }, ignoreWhitespace) };
    } catch (reason) {
      return { diff: null, error: p4DisplayError(reason) };
    }
  }, [preview, path, swapped, ignoreWhitespace]);

  const deleted = preview?.action === "delete" || preview?.action === "move/delete";
  const added = preview?.action === "add" || preview?.action === "move/add";
  const shelf = t("p4.shelfAt", { id: changeId }) + (deleted ? " · " + t("p4.deletedFile") : added ? " · " + t("p4.addedFile") : "");
  const workspace = t("p4.workspaceFile") + (preview?.workspaceMissing ? " · " + t("p4.missingFile") : "");
  const captions: [string, string] = swapped ? [workspace, shelf] : [shelf, workspace];
  const unavailable = deleted && preview?.workspaceMissing;
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="flex h-[86vh] flex-col gap-3 sm:max-w-[94vw]">
      <div className="flex items-center gap-2 pr-8">
        <DialogHeader className="flex-1">
          <DialogTitle className="flex items-center gap-2"><FileDiffIcon className="size-4" />{t("p4.diffWorkspace")}</DialogTitle>
          <DialogDescription className="truncate font-mono text-xs" title={path}>{path}</DialogDescription>
        </DialogHeader>
        <Button variant="outline" size="sm" disabled={!preview || unavailable} onClick={() => setSwapped(value => !value)}>
          <ArrowRightLeftIcon />{t("p4.swapSides")}
        </Button>
        <Button variant="ghost" size="icon-sm" aria-label={t("common.refresh")} title={t("common.refresh")} disabled={!result} onClick={refresh}>
          <RefreshCwIcon />
        </Button>
      </div>
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-md border">
        {unavailable ? <>
          <DiffLabels pair={captions} split />
          <p role="status" className="p-6 text-center text-sm text-muted-foreground">{t("p4.previewUnavailable.missing")}</p>
        </> : <P4Diff diff={diff} loading={!result} error={result?.error ?? error} onRetry={refresh} empty={t("p4.noTextDifferences")}
          captions={captions}
          fileSource={preview ? { kind: "shelfWorkspace", path, changeId, swapped, fingerprint: preview.fingerprint } : undefined} />}
      </div>
    </DialogContent>
  </Dialog>;
}
