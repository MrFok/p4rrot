import type { ComponentProps, ReactNode } from "react";
import { columnWidths, ColumnResizeHandle, ResizableColumns } from "@/components/ui/resizable-columns";
import { useTranslation } from "@/i18n";
import { AuthorName, ExactTime } from "@/components/revision-meta";
import { changeSummary } from "@/lib/p4";
import { cn } from "@/lib/utils";

const limits = {
  change: { min: 76, max: 320, initial: "6.25rem" },
  user: { min: 40, max: 480, initial: "min(20%, 5rem)" },
};
const descriptionMin = 48;
const columns = "grid items-center gap-x-1.5 text-xs";
const [changeWidth, userWidth] = columnWidths(limits, ["change", "user"], "100% - 0.75rem", descriptionMin);
const grid = { gridTemplateColumns: `${changeWidth} ${userWidth} minmax(0, 1fr)` };

function DescriptionCell({ children, date }: { children: ReactNode; date?: ReactNode }) {
  return <span className="@container/summary min-w-0" data-column-fill={descriptionMin}>
    <span className={cn("grid items-center", date && "@min-[17rem]/summary:grid-cols-[minmax(0,1fr)_7.25rem]")}>
      {children}
      {date}
    </span>
  </span>;
}

export function ChangelistColumns({ children, view, expandable = false }: {
  children: ReactNode;
  view: "pending" | "submitted" | "shelves";
  expandable?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <ResizableColumns key={view} storageKey={`p4rrot.columns.${view}.v1`} className="min-w-[13.25rem]" limits={limits}>
      <div style={grid} className={cn(columns, "sticky top-0 z-10 min-h-7 border-b bg-background pe-2 font-medium text-muted-foreground", expandable ? "ps-7" : "ps-2")}>
        <span className="relative flex min-w-0 items-center self-stretch">
          <span className="truncate">{t("p4.changeColumn")}</span>
          <ColumnResizeHandle name="change" label={t("p4.changeColumn")} className="-right-2.25" />
        </span>
        <span className="relative flex min-w-0 items-center self-stretch">
          <span className="truncate">{t("p4.user")}</span>
          <ColumnResizeHandle name="user" label={t("p4.user")} className="-right-2.25" />
        </span>
        <DescriptionCell date={view === "submitted" && !expandable &&
          <span className="hidden text-end @min-[17rem]/summary:block">{t("p4.dateColumn")}</span>}>
          <span className="truncate">{t("p4.description")}</span>
        </DescriptionCell>
      </div>
      {children}
    </ResizableColumns>
  );
}

type ChangelistRowProps = Omit<ComponentProps<"button">, "children"> & {
  badge: ReactNode;
  user: string;
  description: string;
  fallback?: string;
  time?: number;
  expandable?: boolean;
};

export function ChangelistRow({ badge, user, description, fallback, time, expandable = false, className, style, ...props }: ChangelistRowProps) {
  const { t } = useTranslation();
  const summary = changeSummary(description) || fallback || t("p4.noDescription");
  return (
    <button type="button" {...props} style={{ ...style, ...grid }} className={cn(columns, "min-w-0 py-1.5 text-start",
      expandable ? "flex-1" : "w-full rounded-md px-2 hover:bg-muted/70", className)}>
      <span className="flex min-w-0 items-center gap-1.5 self-stretch overflow-x-clip">{badge}</span>
      <span className="min-w-0 truncate text-muted-foreground" title={user}>
        {expandable ? user : <AuthorName name={user} vcs="perforce" className="w-auto min-w-0" />}
      </span>
      <DescriptionCell date={time !== undefined && <ExactTime time={time} className="w-auto truncate text-start @min-[17rem]/summary:text-end" />}>
        <span className="truncate" title={time === undefined ? description.trim() || summary : undefined}>{summary}</span>
      </DescriptionCell>
    </button>
  );
}
