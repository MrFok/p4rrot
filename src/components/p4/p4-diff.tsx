import { Button } from "@/components/ui/button";
import { DiffToolbar } from "@/components/diff-toolbar";
import { DiffLabels, diffLabels } from "./p4-diff-labels";
import { openPinnedDiffWindow } from "@/lib/p4-file-window";
import { toast } from "sonner";
import { DiffTabContext } from "./p4-diff-tab";
import { useContext, useMemo } from "react";
import { useP4Pick } from "@/state/p4-context";
import type { TextPair, DiffToolSource } from "@/lib/diff-tools";
import { useTranslation } from "@/i18n";
import { DiffCode } from "@/components/diff-code";
import { isChange } from "@/lib/diff-select";
import { DiffSearchBar, DiffSearchScope } from "@/components/diff-search";
import { P4ImageDiff } from "@/components/p4/p4-image-diff";
import { isImagePath } from "@/components/image-diff";
import type { P4FileSource, P4OpenedDiff } from "@/types/p4";
import { PreviewPath } from "./p4-preview-controls";
import { DiffSkeleton } from "@/components/skeletons";
import { cn } from "@/lib/utils";
import { useWorkspaceSelect } from "@/state/workspace-context";
import { p4ComparisonDiff } from "@/lib/p4-comparison";
import { p4DisplayError } from "@/lib/p4-operation-preview";

export function P4Diff({
  diff: preview,
  loading,
  error: readError,
  onRetry,
  empty,
  captions: explicitCaptions,
  changeId,
  revisionAction,
  onNextFile,
  onPrevFile,
  chrome = true,
  cached = false,
  fileSource,
  textSource,
}: {
  diff: P4OpenedDiff | null;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
  empty: string;
  onNextFile?: () => void;
  onPrevFile?: () => void;
  captions?: [string, string];
  changeId?: string;
  revisionAction?: string;
  chrome?: boolean;
  cached?: boolean;
  fileSource?: P4FileSource;
  textSource?: TextPair;
}) {
  const { t } = useTranslation();
  const openTab = useContext(DiffTabContext);
  const originalDiff = preview && "unavailable" in preview ? null : preview;
  const prefs = useWorkspaceSelect(state => state.prefs);
  const { connection } = useP4Pick(["connection"]);
  const source: Exclude<DiffToolSource, {kind:"git"}> | null = textSource ? {kind:"text", ...textSource} : fileSource && connection ? {kind:"perforce", connection, source:fileSource} : null;
  const before = textSource?.before;
  const after = textSource?.after;
  const path = textSource?.path;
  const { diff, error } = useMemo(() => {
    if (!prefs.diffIgnoreWhitespace || !originalDiff || originalDiff.binary ||
        path === undefined || before === undefined || after === undefined) {
      return { diff: originalDiff, error: null };
    }
    try {
      return { diff: p4ComparisonDiff({ kind: "text", path, before, after }, true), error: null };
    } catch (caught) {
      return { diff: originalDiff, error: p4DisplayError(caught) };
    }
  }, [prefs.diffIgnoreWhitespace, originalDiff, path, before, after]);
  const captions = explicitCaptions ?? (fileSource && originalDiff ? diffLabels(fileSource, originalDiff, changeId, revisionAction) : undefined);

  const compact = prefs.diffCompact;
  const compare = fileSource?.kind === "compare";
  const sideBySide = !compact && prefs.diffSplit;
  const image = Boolean(fileSource && diff && isImagePath(diff.path));
  const previewPath = fileSource?.kind === "opened" || fileSource?.kind === "shelf" ? fileSource.path : diff?.path;
  const frame = chrome ? "absolute inset-0" : "min-h-0 flex-1";
  if (readError && !loading) {
    return (
      <div role="alert" className={cn(frame, "space-y-2 overflow-auto p-3 text-sm text-destructive")}>
        <p>{readError}</p>
        {onRetry && <Button variant="outline" size="sm" onClick={onRetry}>{t("common.retry")}</Button>}
      </div>
    );
  }
  if (loading) {
    return (
      <div className={chrome ? "absolute inset-0" : "relative min-h-0 flex-1"}>
        <DiffSkeleton fill />
      </div>
    );
  }
  if (!diff) {
    return (
      <div className={cn("flex items-center justify-center p-6 text-center text-sm text-muted-foreground", frame)}>
        {preview && "unavailable" in preview ? t(`p4.previewUnavailable.${preview.unavailable}`) : empty}
      </div>
    );
  }
  const hasChanges = !diff.binary && diff.lines.some(isChange);
  return (
    <DiffSearchScope lines={diff.lines.map(line => line.kind === "hunk" ? "" : line.content.replace(/\r/g, ""))} enabled={!error && !diff.binary && !image} className={frame}>
      <div className={cn("flex shrink-0 items-center border-b", chrome ? "h-10 justify-between gap-3 px-3" : "h-8 justify-end px-2")}>
        {chrome && (previewPath ? <PreviewPath path={previewPath} /> : <span className="text-sm">{t("p4.diff")}</span>)}
        <DiffToolbar
          cached={cached}
          expand={!image && !diff.binary && !error ? () => {
            void openPinnedDiffWindow({ connection, diff, captions, prefs }).catch(() => toast.error(t("p4.viewFailed")));
          } : undefined}
          pin={openTab && !compare && !image && !diff.binary && !error ? () => openTab({ diff, captions }) : undefined}
          fingerprint={diff.previewFingerprint}
          compact={compact} allowExternalDiff={!compare && !error} textual={!diff.binary && !image} source={source}
          line={chrome ? diff.lines.find(line => line.newLineno)?.newLineno : null} />
      </div>
      <DiffSearchBar />
      {captions && !error && !image && !(compact && hasChanges) && <DiffLabels pair={captions} split={sideBySide} />}
      {error ? <p role="alert" className="p-3 text-sm text-destructive">{error}</p> : fileSource && image ? <P4ImageDiff source={fileSource} refreshIdentity={diff} captions={captions} /> : diff.binary ? (
        <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{t("p4.binaryFile")}</div>
      ) : !diff.truncated && !hasChanges ? (
        <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-muted-foreground">
          {t("p4.noTextDifferences")}
        </div>
      ) : (
        <DiffCode key={diff.path} diff={diff} split={sideBySide} compact={compact} leftLabel={captions?.[0]} rightLabel={captions?.[1]} onNextFile={onNextFile} onPrevFile={onPrevFile} />
      )}
      {diff.truncated && (image || diff.binary || error) ? (
        <div role="alert" className="shrink-0 border-t px-3 py-1.5 text-xs text-destructive">{t("diffReview.incomplete")}</div>
      ) : null}
    </DiffSearchScope>
  );
}
