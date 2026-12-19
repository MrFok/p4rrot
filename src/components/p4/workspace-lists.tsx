import { normalizeRepoPath } from "@/lib/format";
import { useState } from "react";
import { BookmarkIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useTranslation } from "@/i18n";
import type { P4Connection } from "@/types/p4";

export function workspaceKey(c: P4Connection, kind: string) {
  return JSON.stringify(["p4rrot", kind, c.port, c.server, c.user, c.client, normalizeRepoPath(c.root), c.stream, c.charset]);
}

export function useLocalList<T>(key: string, valid: (value: T) => boolean) {
  const { t } = useTranslation();
  function read() {
    try {
      const value = JSON.parse(localStorage.getItem(key) ?? "[]");
      if (Array.isArray(value) && value.every(item => item && valid(item))) return value as T[];
    } catch { /* Storage can be unavailable in a restricted WebView. */ }
    return [];
  }
  const [state, set] = useState(() => ({ key, items: read() }));
  if (key !== state.key) set({ key, items: read() });
  function save(items: T[]) {
    try {
      localStorage.setItem(key, JSON.stringify(items));
      set({ key, items });
      return true;
    } catch {
      toast.error(t("p4.lists.storageError"));
      return false;
    }
  }
  return [state.items, save] as const;
}

export function ListName({ initial = "", names, title, onSave, onCancel }: {
  initial?: string; names: string[]; title: string; onSave: (name: string) => void; onCancel: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(initial);
  const value = name.trim();
  const duplicate = names.some(other => other.toLowerCase() === value.toLowerCase() && other !== initial);
  return <form className="flex gap-2" onSubmit={e => {
    e.preventDefault();
    e.stopPropagation();
    if (value && !duplicate) onSave(value);
  }}>
    <Input autoFocus aria-label={title} placeholder={title} aria-invalid={duplicate} maxLength={64} value={name} onChange={e => setName(e.target.value)} />
    <Button size="sm" disabled={!value || duplicate} type="submit">{t("p4.lists.save")}</Button>
    <Button size="sm" variant="ghost" type="button" onClick={onCancel}>{t("common.cancel")}</Button>
  </form>;
}

type Criteria = { query: string; user?: string; client?: string };
type Preset = Criteria & { name: string };
export function Presets({ connection, kind, criteria, apply }: {
  connection: P4Connection | null; kind: "workspace" | "depot" | "pending" | "submitted" | "shelves";
  criteria: Criteria; apply: (value: Criteria) => void;
}) {
  return connection && <PresetMenu key={workspaceKey(connection, kind)} storage={workspaceKey(connection, "filters-" + kind)}
    criteria={criteria} apply={apply} />;
}

function PresetMenu({ storage, criteria, apply }: { storage: string; criteria: Criteria; apply: (value: Criteria) => void }) {
  const { t } = useTranslation();
  const [items, save] = useLocalList<Preset>(storage, item => typeof item.name === "string" &&
    typeof item.query === "string" && [item.user, item.client].every(v => v == null || typeof v === "string"));
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState<Preset>();
  const label = t("p4.lists.presets");
  return <Dialog open={open} onOpenChange={setOpen}>
    <Button type="button" variant="ghost" size="icon-xs" title={label} aria-label={label} onClick={() => { setEdit(undefined); setOpen(true); }}><BookmarkIcon /></Button>
    <DialogContent aria-describedby={undefined}>
      <DialogTitle>{label}</DialogTitle>
      <div className="max-h-64 overflow-auto">
        {items.map(item => <div key={item.name} className="flex items-center gap-1">
          <Button variant="ghost" className="min-w-0 flex-1 justify-start" onClick={() => { apply(item); setOpen(false); }}>
            <span className="truncate">{item.name}</span>
            <span className="truncate text-xs font-normal text-muted-foreground">{[item.query, item.user, item.client].filter(Boolean).join(" · ")}</span>
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label={t("p4.lists.rename", { name: item.name })} onClick={() => setEdit(item)}><PencilIcon /></Button>
          <Button variant="ghost" size="icon-xs" aria-label={t("p4.lists.remove", { name: item.name })} onClick={() => {
            if (save(items.filter(i => i !== item)) && edit === item) setEdit(undefined);
          }}><Trash2Icon /></Button>
        </div>)}
      </div>
      {edit || criteria.query.trim() || criteria.user || criteria.client ?
        <ListName key={edit?.name ?? ""} initial={edit?.name} names={items.map(item => item.name)} title={t("p4.lists.presetName")}
          onCancel={() => edit ? setEdit(undefined) : setOpen(false)}
          onSave={name => {
            const next = edit ? items.map(i => i === edit ? { ...i, name } : i) : [...items, { ...criteria, name }];
            if (save(next)) setOpen(false);
          }} /> : <p className="text-sm text-muted-foreground">{t("p4.lists.enterFilter")}</p>}
    </DialogContent>
  </Dialog>;
}
