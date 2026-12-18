import { ReadOnlyDiff } from "./p4-read-only-diff";
import { createContext, useState, type ReactNode } from "react";
import { XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useWorkspaceSelect } from "@/state/workspace-context";
import { SyncSelectionHidden } from "@/state/p4-sync-selection";
import { useTranslation } from "@/i18n";
import type { FileDiff } from "@/types/diff";

type Snapshot = { diff: FileDiff; captions?: [string, string] };
export const DiffTabContext = createContext<((snapshot: Snapshot) => void) | null>(null);

export function DiffTabHost({ children, view }: { children: ReactNode; view: string }) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Snapshot>();
  const [activeView, select] = useState<string>();
  const active = !!tab && activeView === view;
  if (activeView && activeView !== view) select(undefined);
  return <DiffTabContext.Provider value={snapshot => { setTab(snapshot); select(view); }}>
    {tab && <div data-pinned-diff={active ? "" : undefined} className="flex h-9 shrink-0 items-center gap-1 border-b px-2">
      <Button size="xs" variant={active ? "ghost" : "secondary"} aria-pressed={!active} onClick={() => select(undefined)}>{t("p4.workspace")}</Button>
      <Button size="xs" className="min-w-0" variant={active ? "secondary" : "ghost"} aria-pressed={active} title={tab.diff.path} onClick={() => select(view)}>
        <span className="truncate">{tab.diff.path.split(/[/\\]/).pop()}</span>
      </Button>
      <Button size="icon-xs" variant="ghost" aria-label={t("common.close")} onClick={() => setTab(undefined)}><XIcon /></Button>
    </div>}
    <div inert={active} className={active ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
      <SyncSelectionHidden.Provider value={active}>{children}</SyncSelectionHidden.Provider>
    </div>
    {active && <PreviewTab {...tab} />}
  </DiffTabContext.Provider>;
}

function PreviewTab({ diff, captions }: Snapshot) {
  const prefs = useWorkspaceSelect(state => state.prefs);
  return <ReadOnlyDiff target={{ kind: "pinned", path: diff.path, captions }} diff={diff} display={prefs} />;
}
