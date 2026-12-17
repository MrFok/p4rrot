import { useState } from "react";
import { useTranslation } from "@/i18n";
import type { FileWindowDisplay, FileWindowTarget, PinnedDiffTarget } from "@/lib/p4-file-window";
import type { P4OpenedDiff } from "@/types/p4";
import { diffLabels, DiffLabels } from "./p4-diff-labels";
import { DiffCode } from "@/components/diff-code";
import { DiffLayoutButtons } from "@/components/diff-layout-buttons";
import { DiffSearchBar, DiffSearchButton, DiffSearchScope } from "@/components/diff-search";
import { isChange } from "@/lib/diff-select";

export function ReadOnlyDiff({ target, diff, display }: { target: FileWindowTarget | PinnedDiffTarget; diff: P4OpenedDiff; display: FileWindowDisplay }) {
  const { t } = useTranslation();
  const [{ split, compact }, setLayout] = useState({ split: display.diffSplit, compact: display.diffCompact });
  if ("unavailable" in diff) return <p role="alert" className="p-4">{t(`p4.previewUnavailable.${diff.unavailable}`)}</p>;
  if (diff.binary) return <div className="p-4">
    {t("p4.binaryFile")}
    {diff.truncated && <p role="alert" className="text-destructive">{t("diffReview.incomplete")}</p>}
  </div>;
  const pair = target.kind === "pinned" ? target.captions : target.kind !== "history" ? diffLabels(target, diff) : undefined;
  const labels = pair && <DiffLabels pair={pair} split={!compact && split} />;
  const hasChanges = diff.lines.some(isChange);
  if (!diff.truncated && !hasChanges) return <>
    {target.kind === "pinned" && labels}
    <p className="p-4">{t("p4.noTextDifferences")}</p>
  </>;
  return <DiffSearchScope className="flex-1" lines={diff.lines.map(line => line.kind === "hunk" ? "" : line.content.replace(/\r/g, ""))}>
    <div className="flex shrink-0 items-center justify-end gap-1 border-b px-2 py-1">
      <DiffSearchButton />
      <DiffLayoutButtons split={split} compact={compact} onChange={patch => setLayout(current => ({ ...current, ...patch }))} />
    </div>
    <DiffSearchBar />
    {!(compact && hasChanges) && labels}
    <DiffCode diff={diff} split={!compact && split} compact={compact} leftLabel={pair?.[0]} rightLabel={pair?.[1]} />
  </DiffSearchScope>;
}
