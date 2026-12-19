import { createContext, useContext, useLayoutEffect, useState, type Dispatch, type ReactNode, type SetStateAction } from "react";
import type { P4Connection } from "@/types/p4";

type Selection = { connection: P4Connection; paths: string[] };
const SelectionContext = createContext<Selection | null>(null);
const PublishContext = createContext<Dispatch<SetStateAction<Selection | null>> | null>(null);
export const SyncSelectionHidden = createContext(false);
export const PendingTreeSelection = createContext<{ treeActive: boolean; selectPending: () => void } | null>(null);

export function validSyncTargets(paths: string[]) {
  return paths.length > 0 && paths.every(path => path && path !== "//" && path !== "//..." &&
    !path.replace(/[/\\]\.\.\.$/, "").includes("..."));
}

export function SyncSelectionProvider({ children }: { children: ReactNode }) {
  const [selection, publish] = useState<Selection | null>(null);
  return <PublishContext.Provider value={publish}>
    <SelectionContext.Provider value={selection}>{children}</SelectionContext.Provider>
  </PublishContext.Provider>;
}

export function useSyncTargets(connection: P4Connection | null, paths: string[] | null) {
  const publish = useContext(PublishContext);
  const hidden = useContext(SyncSelectionHidden);
  useLayoutEffect(() => {
    if (!publish || hidden || !connection || !paths || !validSyncTargets(paths)) return;
    const selection = { connection, paths };
    publish(selection);
    return () => publish(current => current === selection ? null : current);
  }, [connection, hidden, paths, publish]);
}

export function useSyncSelection(connection: P4Connection | null) {
  const selection = useContext(SelectionContext);
  return selection && selection.connection === connection ? selection.paths : null;
}
