import { createContext, useContext, useState, useSyncExternalStore, type ReactNode } from "react";
import type { FileTreeEntry } from "@/components/file-tree";
import type { SubmittedSnapshot } from "./p4-submitted";
import type { ChangeDraft } from "./p4-change-dialog";
import type { P4Connection, P4Revision } from "@/types/p4";

export type P4TreeEntry = FileTreeEntry & { missing?: boolean; outdated?: boolean; ruleIgnored: boolean; p4Status: string };
type Snapshot = { entries: Record<string, P4TreeEntry[]>; epoch: number };
type Trees = Record<"workspace" | "depot", WeakMap<P4Connection, Snapshot>>;

// P4 sessions retain their connection object across view changes and replace it on
// reconnect or stream switch. Closing a tab releases its cache along with its session.
type Cache = Trees & {
  drafts: ReturnType<typeof createDraftStore>;
  submitted: WeakMap<P4Connection, SubmittedSnapshot>;
  pendingLayout: WeakMap<P4Connection, { filter: string; scrollTop: number }>;
  pending: WeakMap<P4Connection, { filter: string; scrollTop: number }>;
  shelves: WeakMap<P4Connection, { user: string; client: string; query: string; id: string; file: string }>;
  revisions: WeakMap<P4Connection, Map<string, P4Revision>>;
};
const TreeCache = createContext<Cache | null>(null);

export function useHistoryCache() {
  return useContext(TreeCache);
}

function createDraftStore() {
  const drafts = new WeakMap<P4Connection, ChangeDraft>();
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    get: (connection: P4Connection) => drafts.get(connection),
    replace(connection: P4Connection, expected: ChangeDraft | undefined, next: ChangeDraft | undefined) {
      if (drafts.get(connection) !== expected) return;
      if (next) drafts.set(connection, next);
      else drafts.delete(connection);
      listeners.forEach(listener => listener());
    },
  };
}

export function usePendingDraft(connection: P4Connection | null) {
  const [local] = useState(createDraftStore);
  const store = useHistoryCache()?.drafts ?? local;
  const draft = useSyncExternalStore(store.subscribe, () => connection ? store.get(connection) : undefined);
  return [draft, (next: ChangeDraft | undefined) => {
    if (connection) store.replace(connection, draft, next);
  }] as const;
}

export function P4TreeCacheProvider({children}: {children: ReactNode}) {
  const [cache] = useState<Cache>(() => ({
    workspace: new WeakMap(),
    depot: new WeakMap(),
    submitted: new WeakMap(),
    pendingLayout: new WeakMap(),
    pending: new WeakMap(),
    drafts: createDraftStore(),
    shelves: new WeakMap(),
    revisions: new WeakMap(),
  }));
  return <TreeCache.Provider value={cache}>{children}</TreeCache.Provider>;
}

export function useTreeCache(mode: keyof Trees) {
  return useContext(TreeCache)?.[mode];
}
