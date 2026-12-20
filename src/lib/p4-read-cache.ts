import type { P4Connection } from "@/types/p4";

function workspaceKey({ port, server, user, client, root, charset, stream }: P4Connection) {
  return JSON.stringify([port, server, user, client, root, charset, stream]);
}

export type ReadScope = "workspace" | "account" | "server";

export function cacheOwner(connection: P4Connection) {
  return { workspace: workspaceKey(connection), port: connection.port, user: connection.user };
}

export function matchesOwner(connection: P4Connection, scope: ReadScope) {
  const key = workspaceKey(connection);
  return (entry: ReturnType<typeof cacheOwner>) => scope === "workspace" ? entry.workspace === key
    : entry.port === connection.port && (scope === "server" || entry.user === connection.user);
}

interface Entry<T> extends ReturnType<typeof cacheOwner> {
  expires: number;
  promise: Promise<T>;
  snapshot?: { value: T; until: number };
}

export function createP4ReadCache<T>(limit: number, ttl: number, retain?: (value: T) => boolean, staleMs = 0) {
  const entries = new Map<string, Entry<T>>();

  function peek(connection: P4Connection, source: unknown) {
    const snapshot = entries.get(JSON.stringify([workspaceKey(connection), source]))?.snapshot;
    return snapshot && snapshot.until > Date.now() ? snapshot.value : undefined;
  }

  function store(key: string, entry: Entry<T>) {
    entries.delete(key);
    entries.set(key, entry);
    if (entries.size > limit) entries.delete(entries.keys().next().value!);
  }

  function remember(connection: P4Connection, source: unknown, value: T) {
    const owner = cacheOwner(connection);
    const key = JSON.stringify([owner.workspace, source]);
    if (retain && !retain(value)) {
      entries.delete(key);
      return;
    }
    const expires = Date.now() + ttl;
    store(key, { ...owner, expires, promise: Promise.resolve(value),
      snapshot: { value, until: expires + staleMs } });
  }

  function read(connection: P4Connection, source: unknown, load: () => Promise<T>) {
    const owner = cacheOwner(connection);
    const key = JSON.stringify([owner.workspace, source]);
    const current = entries.get(key);
    const now = Date.now();
    if (current && current.expires > now) {
      store(key, current);
      return current.promise;
    }

    function discard() {
      if (entries.get(key) === entry) entries.delete(key);
    }
    const promise = load().then(value => {
      if (retain && !retain(value)) discard();
      else entry.snapshot = { value, until: entry.expires + staleMs };
      return value;
    }).catch(error => {
      discard();
      throw error;
    });
    const snapshot = current?.snapshot && current.snapshot.until > now ? current.snapshot : undefined;
    const entry: Entry<T> = { ...owner, expires: now + ttl, promise, snapshot };
    store(key, entry);
    return promise;
  }

  function invalidate(connection: P4Connection, scope: ReadScope = "workspace") {
    const matches = matchesOwner(connection, scope);
    for (const [key, entry] of entries) {
      if (matches(entry)) entries.delete(key);
    }
  }

  return { read, invalidate, peek, remember };
}
