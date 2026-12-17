import { createContext, useContext, useState, type ReactNode } from "react";
import type { FileTreeEntry } from "@/components/file-tree";
import type { SubmittedSnapshot } from "./p4-submitted";
import type { P4Connection, P4Revision } from "@/types/p4";

export type P4TreeEntry = FileTreeEntry & { ruleIgnored: boolean; p4Status: string };
type Snapshot = { entries: Record<string, P4TreeEntry[]>; open: string[]; epoch: number };
type Trees = Record<"workspace" | "depot", WeakMap<P4Connection, Snapshot>>;

// P4 sessions retain their connection object across view changes and replace it on
// reconnect or stream switch. Closing a tab releases its cache along with its session.
type Cache = Trees & {
  submitted: WeakMap<P4Connection, SubmittedSnapshot>;
  pending: WeakMap<P4Connection, { filter: string; grouped: boolean; scrollTop: number }>;
  shelves: WeakMap<P4Connection, { user: string; client: string; query: string; id: string; file: string }>;
  revisions: WeakMap<P4Connection, Map<string, P4Revision>>;
};
const TreeCache = createContext<Cache | null>(null);

export function useHistoryCache() {
  return useContext(TreeCache);
}

export function P4TreeCacheProvider({children}: {children: ReactNode}) {
  const [cache] = useState<Cache>(() => ({
    workspace: new WeakMap(),
    depot: new WeakMap(),
    submitted: new WeakMap(),
    pending: new WeakMap(),
    shelves: new WeakMap(),
    revisions: new WeakMap(),
  }));
  return <TreeCache.Provider value={cache}>{children}</TreeCache.Provider>;
}

export function useTreeCache(mode: keyof Trees) {
  return useContext(TreeCache)?.[mode];
}
