import { useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";
import type { P4StatusFlags } from "@/types/p4";

export function FileRevisionNumbers({ file }: { file: P4StatusFlags & { status?: string } }) {
  const { t } = useTranslation();
  const { haveRev, headRev } = file;
  if (file.shelved || (!haveRev && !headRev)) return null;

  const current = haveRev === 0 ? t("p4.status.notSynced")
    : haveRev === undefined ? t("p4.status.unknownHave")
    : t("p4.status.haveRevision", { value: haveRev });
  const head = headRev ? t("p4.status.headRevision", { value: headRev }) : t("p4.status.unknownHead");
  const label = [current, head].join(" · ");
  return (
    <span role="img" aria-label={label} title={label} className={cn(
      "ml-auto shrink-0 pl-2 font-mono text-[11px] leading-none tabular-nums",
      file.status === "edit" ? "font-medium text-status-edit"
        : file.stale ? "text-status-warning" : "text-foreground/70",
    )}>
      #{haveRev === 0 ? "–" : haveRev ?? "?"}/{headRev ?? "?"}
    </span>
  );
}
