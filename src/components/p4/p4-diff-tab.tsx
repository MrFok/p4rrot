import { FocusContext } from "./focus-tabs";
import { ReadOnlyDiff } from "./p4-read-only-diff";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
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
  const focus = useContext(FocusContext);
  const selectFocus = focus?.select;
  useEffect(() => { selectFocus?.(); }, [view, selectFocus]);
  const [tab, setTab] = useState<Snapshot>();
  const [activeView, select] = useState<string>();
  const active = !!tab && activeView === view;
  if (activeView && activeView !== view) select(undefined);
  return <DiffTabContext.Provider value={snapshot => { selectFocus?.(); setTab(snapshot); select(view); }}>
    {(tab || !!focus?.tabs.length) && <div data-pinned-diff={active ? "" : undefined} className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-b px-2">
      <Button size="xs" variant={active || focus?.active ? "ghost" : "secondary"} aria-pressed={!active && !focus?.active} onClick={() => { selectFocus?.(); select(undefined); }}>{t("p4.workspace")}</Button>
      {focus?.tabs.map(item => <Button key={item.name} size="xs" className="max-w-52 shrink-0"
        variant={focus.active === item ? "secondary" : "ghost"} aria-pressed={focus.active === item}
        onClick={() => { select(undefined); focus.select(item.name); }}><span className="truncate">{item.name}</span></Button>)}
      {tab && <><Button size="xs" className="min-w-0" variant={active ? "secondary" : "ghost"} aria-pressed={active} title={tab.diff.path} onClick={() => { selectFocus?.(); select(view); }}>
        <span className="truncate">{tab.diff.path.split(/[/\\]/).pop()}</span>
      </Button>
      <Button size="icon-xs" variant="ghost" aria-label={t("common.close")} onClick={() => setTab(undefined)}><XIcon /></Button></>}
    </div>}
    <div inert={active} className={active ? "hidden" : "flex min-h-0 flex-1 flex-col"}>
      <SyncSelectionHidden.Provider value={active || !!focus?.active}>{children}</SyncSelectionHidden.Provider>
    </div>
    {active && <PreviewTab {...tab} />}
  </DiffTabContext.Provider>;
}

function PreviewTab({ diff, captions }: Snapshot) {
  const prefs = useWorkspaceSelect(state => state.prefs);
  return <ReadOnlyDiff target={{ kind: "pinned", path: diff.path, captions }} diff={diff} display={prefs} />;
}
