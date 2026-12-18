import { Badge } from "@/components/ui/badge";
import { useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";
import type { P4StatusFlags } from "@/types/p4";

type RevisionFile = P4StatusFlags & { status?: string; rev?: string };

export function FileRevisionNumbers({ file, prefix = "#" }: { file: RevisionFile; prefix?: "" | "#" }) {
  const { t } = useTranslation();
  const { haveRev, headRev, rev } = file;
  const showPair = !file.shelved && Boolean(haveRev || headRev);
  if (!showPair && (!rev || !/^[1-9]\d*$/.test(rev))) return null;

  const label = showPair ? [
    haveRev === 0 ? t("p4.status.notSynced")
      : haveRev === undefined ? t("p4.status.unknownHave")
      : t("p4.status.haveRevision", { value: haveRev }),
    headRev ? t("p4.status.headRevision", { value: headRev }) : t("p4.status.unknownHead"),
  ].join(" · ") : t("p4.status.revision", { value: rev });
  return (
    <Badge variant="secondary" role="img" aria-label={label} title={label} className={cn(
      "h-4 shrink-0 rounded-full px-1.5 py-0 font-mono text-[10px] leading-none tabular-nums",
      file.status === "edit" ? "bg-status-edit/10 text-status-edit"
        : file.stale && showPair ? "bg-status-warning/10 text-status-warning" : "bg-foreground/10 text-foreground/80",
    )}>
      {prefix}{showPair ? `${haveRev === 0 ? "–" : haveRev ?? "?"}/${headRev ?? "?"}` : rev}
    </Badge>
  );
}
