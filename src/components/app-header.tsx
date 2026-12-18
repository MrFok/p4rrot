import { useWorkspaceActions } from "@/state/use-workspace-actions";
import { useWorkspacePick } from "@/state/workspace-context";
import { toast } from "sonner";
import { diagnosticsApi } from "@/lib/diagnostics";
import { formatDate, t, useTranslation } from "@/i18n";
import { notificationScope, useSyncNotifications } from "@/lib/sync-notifications";
import { useP4Pick } from "@/state/p4-context";
import { Popover } from "radix-ui";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";
import {
  BellIcon,
  ChevronDownIcon,
  CircleCheckIcon,
  InfoIcon,
  OctagonXIcon,
  PlusIcon,
  ScrollTextIcon,
  SearchIcon,
  TriangleAlertIcon,
  XIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HoverTip, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { ActivityMeter } from "@/components/activity-meter";
import { P4Header } from "@/components/p4/p4-header";
import { VcsIcon } from "@/components/vcs-icon";
import { WindowControls } from "@/components/window-controls";
import { disambiguateRepoLabels } from "@/lib/format";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { cn } from "@/lib/utils";
import { desktopPlatform } from "@/lib/desktop-platform";
import type { AppTab } from "@/state/session";

export function AppHeader() {
  useTranslation();
  const { tabs, activeTab, activeTabId, setActiveTab, closeTab, reorderTabs, openWelcomeTab } = useWorkspaceActions();
  const { setOpenPanel } = useWorkspacePick(["setOpenPanel"]);
  const repoOpen = activeTab.kind === "repo";
  return (
    <header className="shrink-0 bg-background">
      <div className={cn("flex items-stretch", desktopPlatform() === "macos" ? "h-11 pl-[84px]" : "h-9")}>
        <Button variant="ghost" size="sm" className="my-auto mx-1" onClick={openWelcomeTab}>p4rrot</Button>
        <TabStrip
          tabs={tabs}
          activeTabId={activeTabId}
          setActiveTab={setActiveTab}
          closeTab={closeTab}
          reorderTabs={reorderTabs}
          onOpenWelcome={() => openWelcomeTab()}
        />
        <WindowControls />
      </div>

      <div className="flex h-9 items-center gap-1.5 border-y px-2">
        {repoOpen && <P4Header />}
        <ActivityMeter />
        <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label={t("desktop.commandPalette.command_palette")} onClick={() => setOpenPanel("palette")}><SearchIcon /></Button>
        {repoOpen && <SyncNotifications />}
      </div>
    </header>
  );
}

const notificationIcons = {
  success: <CircleCheckIcon className="text-diff-add" />,
  warning: <TriangleAlertIcon className="text-status-warning" />,
  error: <OctagonXIcon className="text-destructive" />,
  info: <InfoIcon className="text-muted-foreground" />,
};

function SyncNotifications() {
  const { t } = useTranslation();
  const { connection } = useP4Pick(["connection"]);
  const client = connection ? notificationScope(connection) : "";
  const notifications = useSyncNotifications(client);
  const label = t("desktop.appHeader.notifications");

  return (
    <Popover.Root key={client}>
      <HoverTip label={label}>
        <Popover.Trigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={label}>
            <BellIcon />
          </Button>
        </Popover.Trigger>
      </HoverTip>
      <Popover.Portal>
        <Popover.Content
          align="end"
          sideOffset={6}
          collisionPadding={8}
          aria-label={label}
          className="z-50 flex max-h-(--radix-popover-content-available-height) w-88 max-w-(--radix-popover-content-available-width) flex-col rounded-lg border bg-popover text-popover-foreground shadow-md"
        >
          <h2 className="px-3 py-2 text-sm font-medium">{label}</h2>
          {notifications.length ? (
            <ol className="divide-y overflow-y-auto border-t text-sm" aria-live="polite">
              {notifications.map(({ id, kind, message, timestamp }) => (
                <li key={id} className="flex items-start gap-2 px-3 py-2">
                  <span aria-hidden className="mt-0.5 shrink-0 [&_svg]:size-4">{notificationIcons[kind]}</span>
                  <span className="min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{message}</span>
                  <time className="mt-0.5 shrink-0 text-xs tabular-nums text-muted-foreground"
                    dateTime={new Date(timestamp).toISOString()} title={formatDate(timestamp, { dateStyle: "medium", timeStyle: "medium" })}>
                    {formatDate(timestamp, { timeStyle: "short" })}
                  </time>
                </li>
              ))}
            </ol>
          ) : (
            <p className="px-3 pb-3 text-sm text-muted-foreground">{t("desktop.appHeader.no_notifications")}</p>
          )}
          <div className="border-t p-1">
            <Popover.Close asChild>
              <Button variant="ghost" size="sm" className="w-full justify-start gap-2" onClick={() => {
                void diagnosticsApi.openDirectory().catch(() => toast.error(t("desktop.diagnosticsSettings.could_not_open_the_diagnostics_folder_try_again")));
              }}>
                <ScrollTextIcon />
                {t("desktop.appHeader.open_logs")}
              </Button>
            </Popover.Close>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function TabStrip({
  tabs: allTabs,
  activeTabId,
  setActiveTab,
  closeTab,
  reorderTabs,
  onOpenWelcome,
}: {
  tabs: AppTab[];
  activeTabId: string;
  setActiveTab: (id: string) => void;
  closeTab: (id: string) => void;
  reorderTabs: (fromId: string, toId: string, place: "before" | "after") => void;
  onOpenWelcome: () => void;
}) {
  useTranslation();
  const tabs = useMemo(
    () => allTabs.filter((tab) => tab.kind === "repo"),
    [allTabs],
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const stripRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ id: string; startX: number; active: boolean } | null>(null);
  const reorderTabsRef = useRef(reorderTabs);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  useLayoutEffect(() => {
    reorderTabsRef.current = reorderTabs;
  });

  useLayoutEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;
    const containerNode = container;
    const measureNode = measure;

    function update() {
      const nodes = Array.from(measureNode.children) as HTMLElement[];
      if (nodes.length === 0) return;
      const gap = 4;
      const moreWidth = 56;
      const plusWidth = 32;
      const dragReserve = 32;
      const available = Math.max(0, containerNode.clientWidth - plusWidth - dragReserve);
      const widths = nodes.map((node) => node.offsetWidth);

      let used = 0;
      let count = 0;
      for (let index = 0; index < widths.length; index += 1) {
        const remaining = widths.length - index - 1;
        const overflowSpace = remaining > 0 ? gap + moreWidth : 0;
        if (count > 0 && used + gap + widths[index] + overflowSpace > available) break;
        used += (count > 0 ? gap : 0) + widths[index];
        count += 1;
      }
      count = Math.max(1, Math.min(count, tabs.length));

      let visible = tabs.slice(0, count);
      if (!visible.some((tab) => tab.id === activeTabId)) {
        const active = tabs.find((tab) => tab.id === activeTabId);
        if (active) {
          visible = [...visible.slice(0, Math.max(visible.length - 1, 0)), active];
        }
      }
      const visibleSet = new Set(visible.map((tab) => tab.id));
      setHiddenIds(tabs.filter((tab) => !visibleSet.has(tab.id)).map((tab) => tab.id));
    }

    update();
    const observer = new ResizeObserver(update);
    observer.observe(container);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [activeTabId, tabs]);

  useEffect(() => {
    function dropTargetAt(clientX: number): { id: string; place: "before" | "after" } | null {
      const nodes = stripRef.current
        ? Array.from(stripRef.current.querySelectorAll<HTMLElement>("[data-tab-id]"))
        : [];
      if (nodes.length === 0) return null;
      for (const node of nodes) {
        const id = node.dataset.tabId;
        if (!id) continue;
        const rect = node.getBoundingClientRect();
        if (clientX < rect.left + rect.width / 2) {
          return { id, place: "before" };
        }
      }
      const lastId = nodes[nodes.length - 1]?.dataset.tabId;
      return lastId ? { id: lastId, place: "after" } : null;
    }

    function onPointerMove(event: globalThis.PointerEvent) {
      const drag = dragRef.current;
      if (!drag) return;
      if (!drag.active && Math.abs(event.clientX - drag.startX) < 6) return;
      if (!drag.active) {
        drag.active = true;
        setDraggingId(drag.id);
      }
      const target = dropTargetAt(event.clientX);
      if (target && target.id !== drag.id) {
        reorderTabsRef.current(drag.id, target.id, target.place);
      }
    }

    function endDrag() {
      if (!dragRef.current) {
        setDraggingId((current) => (current == null ? current : null));
        return;
      }
      dragRef.current = null;
      setDraggingId(null);
    }

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", endDrag);
      window.removeEventListener("pointercancel", endDrag);
    };
  }, []);

  const hidden = tabs.filter((tab) => hiddenIds.includes(tab.id));
  const visible = tabs.filter((tab) => !hiddenIds.includes(tab.id));
  const labels = useMemo(
    () =>
      disambiguateRepoLabels(
        tabs.flatMap((tab) => (tab.kind === "repo" ? [{ path: tab.path, name: tab.name }] : [])),
      ),
    [tabs],
  );

  function canClose(tab: AppTab) {
    return tab.kind === "repo" || tabs.length > 1;
  }

  function tabLabel(tab: AppTab) {
    if (tab.kind === "welcome") return t("desktop.appHeader.welcome");
    if (tab.kind === "repo" && tab.vcs === "perforce") return tab.name;
    return labels.get(tab.path) ?? tab.name;
  }

  function handleTabPointerDown(tabId: string, event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    dragRef.current = { id: tabId, startX: event.clientX, active: false };
    setActiveTab(tabId);
  }

  return (
    <div ref={containerRef} className="relative flex h-full min-w-0 flex-1">
      <div
        ref={measureRef}
        className="pointer-events-none invisible absolute flex items-center gap-1"
        aria-hidden
      >
        {tabs.map((tab) => (
          <TabButton
            key={`measure:${tab.id}`}
            tab={tab}
            label={tabLabel(tab)}
            active={tab.id === activeTabId}
            closable={canClose(tab)}
            onSelect={() => undefined}
            onClose={() => undefined}
          />
        ))}
      </div>
      <div
        ref={stripRef}
        className={cn("flex h-full w-full min-w-0 items-center gap-1 pl-1", draggingId && "select-none")}
      >
        {visible.map((tab) => (
          <TabButton
            key={tab.id}
            tab={tab}
            label={tabLabel(tab)}
            active={tab.id === activeTabId}
            closable={canClose(tab)}
            dragging={tab.id === draggingId}
            onSelect={() => setActiveTab(tab.id)}
            onClose={() => closeTab(tab.id)}
            onPointerDown={(event) => handleTabPointerDown(tab.id, event)}
          />
        ))}
        {hidden.length > 0 ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" size="sm" className="shrink-0 px-1.5">
                {hidden.length}
                <ChevronDownIcon />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-52">
              {hidden.map((tab) => {
                const label = tabLabel(tab);
                return (
                  <DropdownMenuItem
                    key={tab.id}
                    className="gap-2"
                    onClick={() => setActiveTab(tab.id)}
                  >
                    <VcsIcon vcs={tab.kind === "repo" ? tab.vcs : "git"} className="size-3.5 shrink-0" />
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    {canClose(tab) ? (
                      <button
                        type="button"
                        className="flex size-4 items-center justify-center rounded-sm hover:bg-muted"
                        aria-label={t("common.closeNamed", { name: label })}
                        onClick={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          closeTab(tab.id);
                        }}
                      >
                        <XIcon className="size-3" />
                      </button>
                    ) : null}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-8 shrink-0 text-muted-foreground"
              aria-label={t("desktop.appHeader.welcome")}
              onClick={onOpenWelcome}
            >
              <PlusIcon />
            </Button>
          </TooltipTrigger>
          <TooltipContent>{t("desktop.appHeader.welcome")}</TooltipContent>
        </Tooltip>
        <div
          className="h-full min-h-9 min-w-8 flex-1"
          data-tauri-drag-region
          onDoubleClick={() => void getCurrentWindow().toggleMaximize()}
        />
      </div>
    </div>
  );
}

function TabButton({
  tab,
  label,
  active,
  closable,
  dragging = false,
  onSelect,
  onClose,
  onPointerDown,
}: {
  tab: AppTab;
  label: string;
  active: boolean;
  closable: boolean;
  dragging?: boolean;
  onSelect: () => void;
  onClose: () => void;
  onPointerDown?: (event: PointerEvent<HTMLDivElement>) => void;
}) {
  useTranslation();
  const hint = tab.kind === "welcome" ? t("desktop.appHeader.open_or_clone_a_repository") : tab.path;
  const interactive = Boolean(onPointerDown);

  function handleAuxClick(event: MouseEvent<HTMLButtonElement>) {
    if (event.button === 1 && closable) {
      event.preventDefault();
      onClose();
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          data-tab-id={interactive ? tab.id : undefined}
          onPointerDown={onPointerDown}
          className={cn(
            "group flex h-8 max-w-52 shrink-0 items-center rounded-md pr-1 text-sm",
            interactive && "cursor-grab touch-none",
            dragging && "cursor-grabbing opacity-60",
            active
              ? "bg-muted text-foreground"
              : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
          )}
        >
          <button
            type="button"
            onClick={onSelect}
            onAuxClick={handleAuxClick}
            className="flex min-w-0 flex-1 items-center gap-1.5 px-2"
          >
            {tab.kind === "repo" ? <VcsIcon vcs={tab.vcs} className="size-3.5 shrink-0" /> : null}
            <span className="truncate">{label}</span>
          </button>
          {closable ? (
            <button
              type="button"
              className={cn(
                "flex size-4 items-center justify-center rounded-sm hover:bg-background/80",
                active
                  ? "opacity-100"
                  : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 focus-visible:opacity-100",
              )}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={onClose}
              aria-label={t("common.closeNamed", { name: label })}
            >
              <XIcon className="size-3" />
            </button>
          ) : null}
        </div>
      </TooltipTrigger>
      <TooltipContent>{hint}</TooltipContent>
    </Tooltip>
  );
}
