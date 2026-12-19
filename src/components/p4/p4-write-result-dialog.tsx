import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTranslation } from "@/i18n";
import { useWindowedRows } from "@/lib/use-windowed-rows";
import { useMemo } from "react";
import type { WriteResult } from "@/state/p4-write-results";

export function P4WriteResultDialog({ operation, targets, diagnostic, refreshError, unchecked, close }: WriteResult & { close: () => void }) {
  const { t } = useTranslation();
  const totals = useMemo(() => {
    const counts = { completed: 0, failed: 0, skipped: 0, unknown: 0 };
    for (const target of targets) counts[target.status]++;
    return Object.entries(counts).filter(([, count]) => count > 0);
  }, [targets]);
  const { viewportRef, start, end, before, after } = useWindowedRows(targets.length, 52, 6, 320);
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="max-h-[90vh] overflow-auto sm:max-w-2xl">
      <DialogHeader className="pr-7">
        <DialogTitle>{t("p4.writeResult.title", { operation })}</DialogTitle>
        <DialogDescription className="break-words text-foreground">{diagnostic}</DialogDescription>
      </DialogHeader>
      {refreshError && <p role="alert" className="break-words text-sm text-destructive">{refreshError}</p>}
      {unchecked && <p className="text-sm">{t("p4.writeResult.unchecked")}</p>}
      {targets.length > 6 && <p className="text-xs font-medium tabular-nums">
        {totals.map(([status, count]) => `${t(`p4.writeResult.${status}`)} ${count}`).join(" · ")}
      </p>}
      <div role="list" tabIndex={0} ref={viewportRef} className="max-h-[45vh] overflow-auto rounded-md border">
        <div style={{ paddingTop: before, paddingBottom: after }}>
          {targets.slice(start, end).map(({ status, path, step, openedIn }, index) => (
            <div key={start + index} role="listitem" aria-posinset={start + index + 1} aria-setsize={targets.length}
              className="flex h-[52px] items-center gap-3 border-b px-3 text-xs last:border-0">
              <span className="w-20 shrink-0 font-medium">{t(`p4.writeResult.${status}`)}</span>
              <div className="min-w-0">
                <div className="truncate" title={path}>{path}</div>
                <div className="truncate text-muted-foreground">{[step, openedIn
                  ? openedIn === "default" ? t("p4.writeResult.openDefault") : t("p4.writeResult.openChange", { id: openedIn })
                  : unchecked && t("p4.writeResult.unknownLocation")].filter(Boolean).join(" · ")}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
      <p className="text-xs text-muted-foreground">{t("p4.writeResult.review")}</p>
    </DialogContent>
  </Dialog>;
}
