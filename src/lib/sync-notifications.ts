import { useSyncExternalStore } from "react";
import type { P4OutputNotice } from "@/lib/p4-output-notice";
import type { P4Connection } from "@/types/p4";

interface SyncNotification extends P4OutputNotice {
  id: number;
  timestamp: number;
}

const historyLimit = 10;
const empty: readonly SyncNotification[] = [];
const history = new Map<string, readonly SyncNotification[]>();
const listeners = new Set<() => void>();
let nextId = 0;

export function notificationScope(connection: P4Connection) {
  return JSON.stringify([connection.port, connection.user, connection.client, connection.root]);
}

export function notifySync(kind: P4OutputNotice["kind"], message: string, client: string): void {
  if (!client || !message.trim()) return;
  const entry = { id: ++nextId, timestamp: Date.now(), kind, message };
  const previous = history.get(client) ?? empty;
  history.delete(client);
  history.set(client, [entry, ...previous.slice(0, historyLimit - 1)]);
  if (history.size > 32) history.delete(history.keys().next().value!);
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSyncNotifications(client: string) {
  const snapshot = () => history.get(client) ?? empty;
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
