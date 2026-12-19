import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDownIcon, ChevronRightIcon, FileIcon, FolderIcon, FolderPlusIcon, PencilIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContextMenuItem, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useTranslation } from "@/i18n";
import { sameRepoPath } from "@/lib/format";
import { joinRoot } from "@/lib/file-search";
import { p4Api, relativeToRoot } from "@/lib/p4";
import type { P4Connection } from "@/types/p4";
import { ListName, useLocalList, workspaceKey } from "./workspace-lists";

type Mode = "workspace" | "depot";
type Item = { path: string; dir: boolean; mode: Mode };
type Tab = { name: string; items: Item[] };
type Focus = {
  connection: P4Connection;
  tabs: Tab[];
  active?: Tab;
  select: (name?: string) => void;
  add: (item: Item, tab?: Tab) => void;
  remove: (tab: Tab, item: Item) => void;
  rename: (tab: Tab) => void;
};
export const FocusContext = createContext<Focus | null>(null);

export function FocusProvider({ connection, children }: { connection: P4Connection; children: ReactNode }) {
  return <WorkspaceFocus key={workspaceKey(connection, "focus")} connection={connection}>{children}</WorkspaceFocus>;
}

function WorkspaceFocus({ connection, children }: { connection: P4Connection; children: ReactNode }) {
  const { t } = useTranslation();
  const [tabs, save] = useLocalList<Tab>(workspaceKey(connection, "focus"), tab =>
    typeof tab.name === "string" && Array.isArray(tab.items) && tab.items.every(i =>
      typeof i.path === "string" && typeof i.dir === "boolean" && ["workspace", "depot"].includes(i.mode)));
  const [name, select] = useState<string>();
  const [edit, setEdit] = useState<{ tab?: Tab; item?: Item }>();
  const active = tabs.find(tab => tab.name === name);
  function add(item: Item, tab?: Tab) {
    if (!tab) return setEdit({ item });
    if (!tab.items.some(i => i.mode === item.mode && i.path === item.path)) {
      save(tabs.map(current => current === tab ? { ...tab, items: [...tab.items, item] } : current));
    }
  }
  function remove(tab: Tab, item: Item) {
    const items = tab.items.filter(i => i !== item);
    const next = items.length ? tabs.map(i => i === tab ? { ...tab, items } : i) : tabs.filter(i => i !== tab);
    if (save(next) && !items.length) select(undefined);
  }
  const title = edit?.tab ? t("p4.lists.rename", { name: edit.tab.name }) : t("p4.lists.newTab");
  return <FocusContext.Provider value={{ connection, tabs, active, select, add, remove, rename: tab => setEdit({ tab }) }}>
    {children}
    {edit && <Dialog open onOpenChange={open => !open && setEdit(undefined)}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>{title}</DialogTitle>
        <ListName title={t("p4.lists.tabName")} names={tabs.map(i => i.name)} initial={edit.tab?.name}
          onCancel={() => setEdit(undefined)} onSave={next => {
            const updated = edit.item ? [...tabs, { name: next, items: [edit.item] }]
              : tabs.map(i => i === edit.tab ? { ...i, name: next } : i);
            if (!save(updated)) return;
            if (edit.item || edit.tab === active) select(next);
            setEdit(undefined);
          }} />
      </DialogContent>
    </Dialog>}
  </FocusContext.Provider>;
}

export function AddToFocus({ path, dir, mode }: Item) {
  const focus = useContext(FocusContext);
  const { t } = useTranslation();
  if (!focus) return null;
  const item = { path, dir, mode };
  return <ContextMenuSub>
    <ContextMenuSubTrigger><FolderPlusIcon />{t("p4.lists.add")}</ContextMenuSubTrigger>
    <ContextMenuSubContent>
      {focus.tabs.map(tab => <ContextMenuItem key={tab.name} onSelect={() => focus.add(item, tab)}
        disabled={tab.items.some(i => i.path === path && i.mode === mode)}>{tab.name}</ContextMenuItem>)}
      <ContextMenuItem onSelect={() => focus.add(item)}>{t("p4.lists.newTab")}</ContextMenuItem>
    </ContextMenuSubContent>
  </ContextMenuSub>;
}

export function FocusPanel({ connection, offline, reveal }: {
  connection: P4Connection; offline: boolean; reveal: (item: Item, mode: Mode) => void;
}) {
  const focus = useContext(FocusContext);
  const { t } = useTranslation();
  const tab = focus?.active;
  if (!tab || !focus) return null;
  return <div className="min-h-0 flex-1 overflow-auto p-2">
    <div className="mb-2 flex items-center gap-2 border-b pb-1">
      <strong className="truncate text-sm">{tab.name}</strong>
      <Button size="icon-xs" variant="ghost" aria-label={t("p4.lists.rename", { name: tab.name })} onClick={() => focus.rename(tab)}><PencilIcon /></Button>
    </div>
    {tab.items.map(item => <FocusRow key={JSON.stringify([tab.name, item.mode, item.path])}
      {...{ item, connection, offline, reveal }} remove={() => focus.remove(tab, item)} />)}
  </div>;
}

function FocusRow({ item, connection, offline, reveal, remove }: {
  item: Item; connection: P4Connection; offline: boolean;
  reveal: (item: Item, mode: Mode) => void; remove?: () => void;
}) {
  const { t } = useTranslation();
  const [children, setChildren] = useState<Item[]>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const request = useRef(0);
  useEffect(() => () => { ++request.current; }, [item, offline]);
  const disabled = offline && item.mode === "depot";
  const name = item.path.split(/[/\\]/).pop() || item.path;
  async function locate(target: Mode) {
    if (item.dir || !remove || target !== "workspace" || item.mode !== "workspace") return reveal(item, target);
    const id = ++request.current;
    setBusy(true);
    setFailed(false);
    try {
      const relative = relativeToRoot(connection.root, item.path);
      const parent = relative.slice(0, Math.max(0, relative.lastIndexOf("/")));
      const rows = await p4Api.offlineList(connection.root, parent);
      if (id !== request.current) return;
      const exists = rows.some(row => !row.dir && sameRepoPath(joinRoot(connection.root, row.path), item.path));
      if (exists) reveal(item, target);
      else setFailed(true);
    } catch {
      if (id === request.current) setFailed(true);
    } finally {
      if (id === request.current) setBusy(false);
    }
  }
  async function toggle() {
    if (!item.dir) return locate(item.mode);
    if (open) { setOpen(false); return; }
    setBusy(true);
    setFailed(false);
    try {
      const relative = relativeToRoot(connection.root, item.path);
      const entries = item.mode === "depot" ? await p4Api.listDepot(connection, item.path)
        : offline ? await p4Api.offlineList(connection.root, relative) : await p4Api.listDir(connection, relative);
      setChildren(entries.map(e => ({ dir: e.dir, mode: item.mode, path: offline ? joinRoot(connection.root, e.path) : e.path })));
      setOpen(true);
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  const Icon = !item.dir ? FileIcon : open ? ChevronDownIcon : ChevronRightIcon;
  return <>
    <div className="flex items-center gap-1 rounded-md hover:bg-muted">
      <Button variant="ghost" size="sm" className="min-w-0 flex-1 justify-start" disabled={disabled || busy}
        aria-expanded={item.dir ? open : undefined} aria-busy={busy} title={item.path} onClick={() => void toggle()}>
        <Icon />{item.dir && <FolderIcon />}<span className="truncate">{remove ? item.path : name}</span>
      </Button>
      {(["workspace", "depot"] as const).map(mode => <Button key={mode} size="xs" variant="ghost"
        disabled={busy || disabled || (offline && mode === "depot")} onClick={() => void locate(mode)}>{t(`p4.${mode}`)}</Button>)}
      {remove && <Button size="icon-xs" variant="ghost" aria-label={t("p4.lists.unpin", { name })} onClick={remove}><XIcon /></Button>}
    </div>
    {(disabled || failed) && <p role="alert" className="pl-6 text-xs text-destructive">{t("p4.lists.unavailable")}</p>}
    {open && <div className="ml-4 border-l pl-2">{children?.map(child => <FocusRow key={child.path} item={child} {...{ connection, offline, reveal }} />)}</div>}
  </>;
}
