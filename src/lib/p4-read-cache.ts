import type { P4Connection } from "@/types/p4";

function workspaceKey({ port, server, user, client, root, charset, stream }: P4Connection) {
  return JSON.stringify([port, server, user, client, root, charset, stream]);
}

interface Entry<T> {
  workspace: string;
  port: string;
  expires: number;
  promise: Promise<T>;
}

export function createP4ReadCache<T>(limit: number, ttl: number, retain?: (value: T) => boolean) {
  const entries = new Map<string, Entry<T>>();

  function read(connection: P4Connection, source: unknown, load: () => Promise<T>) {
    const workspace = workspaceKey(connection);
    const key = JSON.stringify([workspace, source]);
    const current = entries.get(key);
    const now = Date.now();
    if (current) {
      entries.delete(key);
      if (current.expires > now) {
        entries.set(key, current);
        return current.promise;
      }
    }

    function discard() {
      if (entries.get(key) === entry) entries.delete(key);
    }
    const promise = load().then(value => {
      if (retain && !retain(value)) discard();
      return value;
    }).catch(error => {
      discard();
      throw error;
    });
    const entry = { workspace, port: connection.port, expires: now + ttl, promise };
    entries.set(key, entry);
    if (entries.size > limit) entries.delete(entries.keys().next().value!);
    return promise;
  }

  function invalidate(connection: P4Connection, serverWide = false) {
    const workspace = workspaceKey(connection);
    for (const [key, entry] of entries) {
      if (serverWide ? entry.port === connection.port : entry.workspace === workspace) entries.delete(key);
    }
  }

  return { read, invalidate };
}
