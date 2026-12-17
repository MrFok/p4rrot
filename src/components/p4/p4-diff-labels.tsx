import { t } from "@/i18n";
import type { P4FileSource, P4Preview } from "@/types/p4";

export function diffLabels(source: P4FileSource, diff: P4Preview, change?: string, revisionAction?: string): [string, string] | undefined {
  const cl = change && change !== "default" ? " · CL " + change : "";
  const action = source.kind === "revision" ? revisionAction ?? diff.action : diff.action;
  const added = action === "add" || action === "move/add";
  const deleted = action === "delete" || action === "move/delete";
  const deletion = deleted ? " · " + t("p4.deletedFile") : "";
  if (source.kind === "revision") {
    const rev = Number(source.revision);
    const base = rev > 1 ? "#" + (rev - 1) + (added ? " · " + t("p4.noBase") : "") : t("p4.noBase");
    return [base, "#" + source.revision + cl + deletion];
  }
  if (source.kind === "stream") {
    const { kind, change } = source.request;
    return [t("p4.streamBase"), kind === "shelf" ? t("p4.shelfAt", { id: change }) : "CL " + change];
  }
  if (source.kind !== "opened" && source.kind !== "shelf") return;
  const rev = diff.baseRevision;
  const base = source.kind === "opened"
    ? rev ? t("p4.syncedAt", { rev }) : t("p4.syncedRevision")
    : t("p4.shelfBase") + (rev ? " #" + rev : "");
  const target = source.kind === "opened" ? t("p4.workspaceFile") + cl : t("p4.shelfAt", { id: source.changeId });
  return [added ? t("p4.noBase") : base, target + deletion];
}

export function DiffLabels({ pair, split }: { pair: [string, string]; split: boolean }) {
  return (
    <div className="flex shrink-0 items-center border-b text-xs text-muted-foreground">
      <span className="flex-1 truncate px-3 py-1.5" title={pair[0]}>{pair[0]}</span>
      {!split && <span aria-hidden="true">→</span>}
      <span className={split ? "flex-1 truncate border-l px-3 py-1.5" : "flex-1 truncate px-3 py-1.5 text-right"} title={pair[1]}>{pair[1]}</span>
    </div>
  );
}
