import { useLayoutEffect, useRef } from "react";
import { normalizeRepoPath, pathsIgnoreCase, sameRepoPath } from "@/lib/format";
import { p4Api, relativeToRoot } from "@/lib/p4";
import { useExpansion, useExpansionScope } from "@/state/use-p4-expansion";
import type { P4Connection } from "@/types/p4";

type Mode = "workspace" | "depot";
type Update = ReturnType<typeof useExpansion>[1];
type Toggle = (mode: Mode, path: string, expanded: boolean) => void;

export function directorySpec(path: string) {
  const windows = pathsIgnoreCase() && !path.startsWith("//");
  const directory = path.replace(windows ? /[/\\]+$/ : /\/+$/, "");
  return directory + (windows && directory.includes("\\") ? "\\" : "/") + "...";
}

function branch(mode: Mode, root: string, path: string) {
  const depot = mode === "depot";
  if (!path || path.includes("...")) return;
  if (depot && !path.startsWith("//")) return;
  if (!depot && sameRepoPath(path, root)) return [""];
  const parts = (depot ? path.slice(2) : relativeToRoot(root, path)).split("/");
  if (parts.some(part => !part || part === "." || part === "..")) return;
  const keys = [""];
  let current = depot ? "/" : "";
  for (const part of parts) {
    current = current ? current + "/" + part : part;
    keys.push(depot ? current : normalizeRepoPath(current));
  }
  return keys;
}

function directoryMappings(connection: P4Connection, update: Record<Mode, Update>) {
  const { root } = connection;
  type Intent = { id: number; expanded: boolean };
  const revisions = { workspace: new Map<string, Intent>(), depot: new Map<string, Intent>() };
  const queue = new Map<string, () => Promise<void>>();
  let live = true;
  let revision = 0;
  let running = 0;

  function drain() {
    while (live && running < 4 && queue.size) {
      const [key, read] = queue.entries().next().value!;
      queue.delete(key);
      running++;
      void read().finally(() => {
        running--;
        drain();
      });
    }
    if (!running) {
      revisions.workspace.clear();
      revisions.depot.clear();
    }
  }

  const toggle: Toggle = (mode, path, expanded) => {
    const source = path || (mode === "workspace" ? root : "//");
    const keys = path ? branch(mode, root, path) : [""];
    if (!keys) return;
    const key = keys.at(-1)!;
    const id = ++revision;
    revisions[mode].set(key, { id, expanded });
    if (source === "//") return;
    const target = mode === "workspace" ? "depot" : "workspace";
    queue.set(mode + ":" + key, async () => {
      try {
        const mapping = await p4Api.locate(connection, directorySpec(source));
        if (!live || revisions[mode].get(key)?.id !== id) return;
        if (mode === "depot" ? mapping.depot !== source : !sameRepoPath(mapping.local, source)) return;
        const mapped = branch(target, root, target === "depot" ? mapping.depot : mapping.local);
        if (!mapped) return;
        // A newer action on either side wins, including a collapse above this folder.
        const collapsed = (side: Mode, key: string) => {
          const intent = revisions[side].get(key);
          return intent && intent.id > id && !intent.expanded;
        };
        if (expanded && (keys.some(key => collapsed(mode, key)) || mapped.some(key => collapsed(target, key)))) return;
        if ((revisions[target].get(mapped.at(-1)!)?.id ?? 0) > id) return;
        const changes = expanded ? mapped : mapped.slice(-1);
        for (const key of changes) {
          if ((revisions[target].get(key)?.id ?? 0) < id) revisions[target].set(key, { id, expanded });
        }
        update[target](values => {
          const next = new Set(values);
          for (const key of changes) {
            if (key ? expanded : !expanded) next.add(key);
            else next.delete(key);
          }
          return [...next];
        });
      } catch {
        // An unavailable or ambiguous mapping leaves the other tree untouched.
      }
    });
    drain();
  };
  return { toggle, dispose() { live = false; queue.clear(); } };
}

export function useMappedExpansion(connection: P4Connection | null, epoch: number, online: boolean) {
  const scope = useExpansionScope(connection);
  const workspace = useExpansion(scope, "workspace");
  const depot = useExpansion(scope, "depot");
  const [, updateWorkspace] = workspace;
  const [, updateDepot] = depot;
  const mappings = useRef<ReturnType<typeof directoryMappings> | null>(null);
  useLayoutEffect(() => {
    if (!connection || !online) return;
    const current = directoryMappings(connection, { workspace: updateWorkspace, depot: updateDepot });
    mappings.current = current;
    return () => {
      current.dispose();
      mappings.current = null;
    };
  }, [connection, epoch, online, updateWorkspace, updateDepot]);
  const toggle: Toggle = (...args) => mappings.current?.toggle(...args);
  return { scope, workspace, depot, toggle };
}
