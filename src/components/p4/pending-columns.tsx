import type { ReactNode } from "react";
import { columnWidths, ColumnResizeHandle, ResizableColumns } from "@/components/ui/resizable-columns";
import { useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";

const pendingLimits = {
  change: { min: 76, max: 320, initial: "6.25rem" },
  user: { min: 40, max: 480, initial: "min(20%, 5rem)" },
};
const descriptionMin = 48;
export const pendingColumns = "grid items-center gap-x-1.5 text-xs";
const [changeWidth, userWidth] = columnWidths(pendingLimits, ["change", "user"], "100% - 0.75rem", descriptionMin);
export const pendingGrid = { gridTemplateColumns: `${changeWidth} ${userWidth} minmax(0, 1fr)` };

export function PendingColumns({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <ResizableColumns storageKey="p4rrot.columns.pending.v1" limits={pendingLimits}>
      <div style={pendingGrid} className={cn(pendingColumns, "sticky top-0 z-10 min-h-7 border-b bg-background ps-7 pe-2 font-medium text-muted-foreground")}>
        <span className="relative flex min-w-0 items-center self-stretch">
          <span className="truncate">{t("p4.changeColumn")}</span>
          <ColumnResizeHandle name="change" label={t("p4.changeColumn")} className="-right-2.25" />
        </span>
        <span className="relative flex min-w-0 items-center self-stretch">
          <span className="truncate">{t("p4.user")}</span>
          <ColumnResizeHandle name="user" label={t("p4.user")} className="-right-2.25" />
        </span>
        <span className="truncate" data-column-fill={descriptionMin}>{t("p4.description")}</span>
      </div>
      {children}
    </ResizableColumns>
  );
}
