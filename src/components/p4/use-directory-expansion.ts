import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { normalizeRepoPath, pathsIgnoreCase } from "@/lib/format";
import { relativeToRoot } from "@/lib/p4";
import type { useExpansion } from "@/state/use-p4-expansion";
import type { FileTreeEntry } from "@/components/file-tree";

type Options = {
  scope: string;
  state: ReturnType<typeof useExpansion>;
  onToggle?: (path: string, expanded: boolean) => void;
  mode: "workspace" | "depot";
  root?: string;
  entries: Record<string, FileTreeEntry[]>;
  active: boolean;
  epoch: number;
  load: (path: string, live: () => boolean) => Promise<void | FileTreeEntry[]>;
};

const parallelReads = 4;
const collapsedRoot = "";

export function useDirectoryExpansion({ scope, state, onToggle, mode, root, entries, active, epoch, load }: Options) {
  const [saved, update] = state;
  const expanded = !saved?.includes(collapsedRoot);
  const id = useCallback((path: string) => mode === "depot" ? path
    : normalizeRepoPath(root ? relativeToRoot(root, path) : path), [mode, root]);
  const desired = useMemo(() => new Set(saved), [saved]);
  const requests = useRef(new Map<string, "loading" | "ready" | "failed">());
  const [completed, setCompleted] = useState(() => new Map<string, "ready" | "failed" | "loading">());

  useEffect(() => {
    const current = new Map<string, "loading" | "ready" | "failed">();
    requests.current = current;
    return () => { requests.current = new Map(); };
  }, [epoch, scope, load]);

  // Stored paths are hints only. Follow actual directories returned by each
  // refreshed parent; a collapsed ancestor cuts off the entire branch.
  const branches = useMemo(() => {
    const parents = new Map<string, string>();
    if (!desired.size) return parents;
    const queue = [""];
    for (const parent of queue) {
      if (!Array.isArray(entries[parent])) continue;
      for (const child of entries[parent]) {
        if (!child.dir || !child.path || parents.has(child.path)) continue;
        const key = id(child.path);
        if (!key || !desired.has(key)) continue;
        parents.set(child.path, parent);
        queue.push(child.path);
      }
    }
    return parents;
  }, [desired, entries, id]);

  useEffect(() => {
    if (!active || !expanded) return;
    const current = requests.current;
    let available = parallelReads;
    for (const status of current.values()) if (status === "loading") available--;
    function start(path: string) {
      if (available <= 0 || current.has(path)) return;
      available--;
      current.set(path, "loading");
      const live = () => requests.current === current && current.get(path) === "loading";
      function finish(status: "ready" | "failed") {
        if (!live()) return;
        current.set(path, status);
        setCompleted(new Map(current));
      }
      void load(path, live).then(files => {
        if (files && mode === "workspace" && live()) {
          const separator = pathsIgnoreCase() ? "\\" : "/";
          const prefix = path ? id(path) + separator : "";
          const found = new Set(files.filter(file => file.dir).map(file => id(file.path)));
          const missing = new Set([...desired].filter(key => key && key.startsWith(prefix) &&
            !found.has(prefix + key.slice(prefix.length).split(separator)[0])));
          if (missing.size) update(values => (values ?? []).filter(key => !missing.has(key)));
        }
        finish("ready");
      }, () => finish("failed"));
    }
    start("");
    if (current.get("") === "ready") {
      const reachable = new Set([""]);
      for (const [path, parent] of branches) {
        if (!reachable.has(parent)) continue;
        start(path);
        if (current.get(path) === "ready") reachable.add(path);
      }
    }
  }, [active, branches, desired, expanded, id, load, epoch, completed, mode, scope, update]);

  const reveal = useCallback((paths: string[], listed: string[] = []) => {
    for (const path of listed) requests.current.set(path, "ready");
    if (listed.length) setCompleted(new Map(requests.current));
    update(current => {
      const next = new Set(current);
      next.delete(collapsedRoot);
      for (const path of paths) {
        const key = id(path);
        if (key) next.add(key);
      }
      return [...next];
    });
  }, [id, update]);

  function toggle(path: string) {
    const key = path ? id(path) : collapsedRoot;
    if (path && !key) return;
    const failed = requests.current.get(path) === "failed";
    if (failed) {
      requests.current.delete(path);
      setCompleted(new Map(requests.current));
    }
    const opening = path ? failed || !desired.has(key) : !expanded;
    onToggle?.(path, opening);
    update(current => {
      const next = new Set(current);
      if (path ? opening : !opening) next.add(key);
      else next.delete(key);
      return [...next];
    });
  }

  const open = new Set<string>();
  const loading = new Set<string>();
  for (const path of branches.keys()) {
    if (completed.get(path) === "failed") continue;
    if (mode === "workspace" || Array.isArray(entries[path])) open.add(path);
    if (!Array.isArray(entries[path])) loading.add(path);
  }
  return { open, loading, expanded, toggle, reveal, failed: completed.get("") === "failed" };
}
