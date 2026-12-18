import type { P4ChangePage, P4Changelist } from "@/types/p4";

export type TreeRequest = { mode: "workspace" | "depot"; historyPath?: string };
const navigation = new EventTarget();

export function revealFile(path: string) {
  navigation.dispatchEvent(new CustomEvent("locate", { detail: path }));
}

export function onRevealFile(handler: (path: string) => void) {
  const listener = (event: Event) => handler((event as CustomEvent<string>).detail);
  navigation.addEventListener("locate", listener);
  return () => navigation.removeEventListener("locate", listener);
}

export function showTree(mode: TreeRequest["mode"], historyPath?: string) {
  navigation.dispatchEvent(new CustomEvent<TreeRequest>("show", { detail: { mode, historyPath } }));
}

export function onShowTree(handler: (request: TreeRequest) => void) {
  const listener = (event: Event) => handler((event as CustomEvent<TreeRequest>).detail);
  navigation.addEventListener("show", listener);
  return () => navigation.removeEventListener("show", listener);
}

type WorkspaceAction = "checkout" | "submit" | "jump";

export function requestWorkspaceAction(action: WorkspaceAction) {
  navigation.dispatchEvent(new Event(action));
}

export function onWorkspaceAction(action: WorkspaceAction, handler: () => void) {
  navigation.addEventListener(action, handler);
  return () => navigation.removeEventListener(action, handler);
}

export type JumpTarget = { view: "pending" | "submitted"; change: P4Changelist };

export async function findChangelist(
  input: string, pending: P4Changelist[], lookup: (id: string) => Promise<P4ChangePage | null>,
): Promise<JumpTarget | "invalidChange" | "missingChange" | "lookupFailed"> {
  const id = /^#?([1-9]\d*)$/.exec(input.trim())?.[1];
  if (!id || !Number.isSafeInteger(Number(id))) return "invalidChange";
  const local = pending.find(change => change.id === id);
  if (local) return { view: "pending", change: local };
  try {
    const page = await lookup(id);
    if (!page) return "lookupFailed";
    const change = page.changes.find(item => item.id === id);
    return change ? { view: "submitted", change } : "missingChange";
  } catch {
    return "lookupFailed";
  }
}
