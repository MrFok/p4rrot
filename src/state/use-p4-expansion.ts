import { useCallback, useLayoutEffect, useState } from "react";
import { normalizeRepoPath } from "@/lib/format";
import type { P4Connection } from "@/types/p4";

type Owner = Pick<P4Connection, "port" | "user" | "client" | "root"> & Partial<Pick<P4Connection, "stream" | "charset">>;
export type ExpansionOwner = Owner | string | null;
const prefix = "p4rrot.expansion.v1.";

function read(key: string) {
  try {
    return localStorage.getItem(prefix + key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(prefix + key, value);
  } catch {
    // Keep the mounted view usable when webview storage is unavailable.
  }
}

export function useExpansionScope(owner: ExpansionOwner) {
  const root = normalizeRepoPath(typeof owner === "string" ? owner : owner?.root ?? "");
  const connection = typeof owner === "string" ? null : owner;
  const identity = connection ? [root, connection.port, connection.user, connection.client] : [root];
  const ownerKey = "owner." + JSON.stringify(identity);
  // Offline workspace ownership survives restart without the stream or charset.
  const online = connection && ("stream" in connection || "charset" in connection);
  const context = online ? JSON.stringify([connection.stream ?? "", connection.charset ?? ""])
    : read(ownerKey) ?? JSON.stringify(["", ""]);
  useLayoutEffect(() => {
    if (online && read(ownerKey) !== context) write(ownerKey, context);
  }, [online, ownerKey, context]);
  return owner ? JSON.stringify([...identity, context]) : "";
}

function restore(key: string) {
  const raw = key && read(key);
  if (!raw) return;
  try {
    const values: unknown = JSON.parse(raw);
    if (Array.isArray(values) && values.every(value => typeof value === "string")) {
      return [...new Set<string>(values)];
    }
  } catch {
    return;
  }
}

export function useExpansion(scope: string, section: string, legacy?: string[]) {
  const key = scope && section + "." + scope;
  function initial() {
    const stored = restore(key);
    return { key, values: stored ?? legacy, changed: !stored && !!legacy };
  }
  const [state, setState] = useState(initial);
  if (key !== state.key) setState(initial());
  useLayoutEffect(() => {
    if (state.key && state.changed) write(state.key, JSON.stringify(state.values));
  }, [state]);
  const update = useCallback((change: (current: string[] | undefined) => string[]) => {
    setState(previous => previous.key === key ? { key, values: change(previous.values), changed: true } : previous);
  }, [key]);
  return [state.values, update] as const;
}

export function usePendingLegacy(scope: string, root: string, legacy?: string[]) {
  const key = "legacy." + normalizeRepoPath(root);
  const claimed = legacy && read(key);
  useLayoutEffect(() => {
    if (scope && legacy && !claimed) write(key, scope);
  }, [claimed, key, legacy, scope]);
  return scope && (!claimed || claimed === scope) ? legacy : undefined;
}
