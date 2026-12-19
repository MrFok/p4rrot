import { SegmentedControl } from "@/components/ui/segmented-control";
import { useWorkspaceSelect } from "@/state/workspace-context";
import { useTranslation } from "@/i18n";
import { useRef, useState, type ComponentProps, type ReactNode } from "react";
import { SearchIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { HoverTip } from "@/components/ui/tooltip";
import { PreviewToggle } from "./p4-preview-controls";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { usePanelGroupLayout } from "@/state/use-panel-group-layout";
import { isComposingKey } from "@/lib/shortcuts";

function TreeMode({
  mode,
  onMode,
}: {
  mode: "workspace" | "depot";
  onMode?: (mode: "workspace" | "depot") => void;
}) {
  const { t } = useTranslation();
  const order = useWorkspaceSelect(state => state.prefs.p4TreeOrder);
  const workspace = { value: "workspace", label: t("p4.workspace") } as const;
  const depot = { value: "depot", label: t("p4.depot"), disabled: !onMode } as const;
  return (
    <SegmentedControl
      label={t("p4.fileTree")}
      value={mode}
      onChange={onMode ?? (() => {})}
      options={order === "workspaceFirst" ? [workspace, depot] : [depot, workspace]}
    />
  );
}

export function TreeLayout({ hidden, onShow, previewHidden, tree, children, events }: {
  hidden: boolean;
  onShow: () => void;
  previewHidden: boolean;
  tree: ReactNode;
  children: ReactNode;
  events?: Pick<ComponentProps<"div">, "onPointerDownCapture" | "onFocusCapture" | "onClickCapture">;
}) {
  const panels = usePanelGroupLayout("p4Files");
  const singlePane = hidden || previewHidden;
  return <div className="flex min-h-0 min-w-0 flex-1">
    {hidden && <div className="shrink-0 border-r px-1 pt-2"><PreviewToggle panel="p4-tree" hidden onToggle={onShow} /></div>}
    <ResizablePanelGroup {...panels} {...events} disabled={singlePane} orientation="horizontal" className="min-h-0 min-w-0 flex-1">
      <ResizablePanel id="p4-tree" hidden={hidden} defaultSize="23%" minSize="185px" maxSize="38%">
        {tree}
      </ResizablePanel>
      <ResizableHandle hidden={singlePane} />
      <ResizablePanel id="p4-file-main" hidden={previewHidden && !hidden} defaultSize="77%" minSize="60%">
        {children}
      </ResizablePanel>
    </ResizablePanelGroup>
  </div>;
}

export function TreeToolbar({ mode, onMode, query, onQuery, inputProps, onHide, searchActions, children }: {
  mode: "depot" | "workspace";
  onMode?: (mode: "depot" | "workspace") => void;
  query: string;
  onQuery: (text: string) => void;
  inputProps?: Pick<ComponentProps<"input">, "ref" | "onKeyDown" | "title" | "aria-description" | "aria-invalid" | "aria-busy">;
  onHide: () => void;
  searchActions?: ReactNode;
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const label = t("p4.searchFiles");
  const close = () => {
    if (query) onQuery("");
    setEditing(false);
    requestAnimationFrame(() => trigger.current?.focus());
  };
  return <div className="@container shrink-0 border-b">
    <div className="flex h-10 min-w-0 items-center gap-0.5 px-1.5 @max-[230px]:gap-0 @max-[230px]:px-0.5">
      {editing || query ? <>
        <Input {...inputProps} autoFocus spellCheck={false} value={query} className="h-7 min-w-0 flex-1"
          aria-label={label} placeholder={mode === "depot" ? t("p4.nameOrDepotname") : t("p4.filterFiles")}
          onChange={event => onQuery(event.target.value)}
          onKeyDown={event => {
            inputProps?.onKeyDown?.(event);
            if (event.key === "Escape" && !event.defaultPrevented && !isComposingKey(event.nativeEvent)) {
              event.preventDefault();
              close();
            }
          }} />
        {searchActions}
        <Button size="icon-xs" variant="ghost" aria-label={t("p4.closeSearch")} onClick={close}><XIcon /></Button>
      </> : <>
        <div className="mr-auto min-w-0 @max-[230px]:[&_button]:px-1 @max-[205px]:[&_button]:px-0.5">
          <TreeMode mode={mode} onMode={onMode} />
        </div>
        <HoverTip label={label}>
          <Button ref={trigger} size="icon-xs" variant="ghost" aria-label={label} onClick={() => setEditing(true)}><SearchIcon /></Button>
        </HoverTip>
        <PreviewToggle panel="p4-tree" hidden={false} onToggle={onHide} />
        {children}
      </>}
    </div>
  </div>;
}
