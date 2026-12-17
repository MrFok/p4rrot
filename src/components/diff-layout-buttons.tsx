import { Columns2Icon, FoldVerticalIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HoverTip } from "@/components/ui/tooltip";
import { useTranslation } from "@/i18n";

export function DiffLayoutButtons({ split, compact, onChange }: {
  split: boolean;
  compact?: boolean;
  onChange: (patch: { split?: boolean; compact?: boolean }) => void;
}) {
  const { t } = useTranslation();
  const sideBySide = !compact && split;
  return <>
    <HoverTip label={t("git-files.sideBySide")}>
      <Button type="button" size="icon-xs" variant={sideBySide ? "secondary" : "ghost"}
        aria-pressed={sideBySide} aria-label={t("git-files.sideBySide")}
        onClick={() => onChange(compact ? { split: true, compact: false } : { split: !sideBySide })}>
        <Columns2Icon />
      </Button>
    </HoverTip>
    {compact !== undefined && <HoverTip label={t("diffReview.compact")}>
      <Button type="button" size="icon-xs" variant={compact ? "secondary" : "ghost"}
        aria-pressed={compact} aria-label={t("diffReview.compact")}
        onClick={() => onChange({ compact: !compact })}>
        <FoldVerticalIcon />
      </Button>
    </HoverTip>}
  </>;
}
