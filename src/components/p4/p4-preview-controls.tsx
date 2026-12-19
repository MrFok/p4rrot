import { CopyIcon, PanelLeftCloseIcon, PanelLeftOpenIcon, PanelRightCloseIcon, PanelRightOpenIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { HoverTip } from "@/components/ui/tooltip";
import { useTranslation } from "@/i18n";

export function PreviewPath({ path }: { path: string }) {
  const { t } = useTranslation();
  const name = path.replace(/[/\\]+$/, "").split(/[/\\]/).pop() || path;
  async function copy() {
    try {
      await navigator.clipboard.writeText(path);
      toast.success(t("p4.copiedPath"));
    } catch {
      toast.error(t("p4.couldNotCopy"));
    }
  }
  return (
    <div className="min-w-0 flex-1">
      <HoverTip label={path}>
        <Button
          size="sm"
          variant="ghost"
          className="-ml-1 max-w-full gap-1.5 px-1 text-[13px]"
          aria-label={t("p4.copyFilePath")}
          onClick={() => void copy()}
        >
          <span className="truncate">{name}</span>
          <CopyIcon className="text-muted-foreground" />
        </Button>
      </HoverTip>
    </div>
  );
}

export function PreviewToggle({ panel, hidden, onToggle }: {
  panel: "p4-tree" | "p4-file-main" | "p4-diff" | "p4-submitted-main" | "p4-shelves-detail";
  hidden: boolean;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  const tree = panel === "p4-tree";
  const Icon = tree ? (hidden ? PanelLeftOpenIcon : PanelLeftCloseIcon) : (hidden ? PanelRightOpenIcon : PanelRightCloseIcon);
  const label = tree ? t(hidden ? "p4.showTree" : "p4.hideTree")
    : panel === "p4-diff"
    ? t(hidden ? "p4.showDiff" : "p4.hideDiff")
    : t(hidden ? "p4.showPreview" : "p4.hidePreview");
  return (
    <HoverTip label={label}>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={label}
        aria-controls={panel}
        aria-expanded={!hidden}
        onClick={onToggle}
      >
        <Icon />
      </Button>
    </HoverTip>
  );
}
