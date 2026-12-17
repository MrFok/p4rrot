export type TreeRequest = { mode: "workspace" | "depot"; historyPath?: string };
const navigation = new EventTarget();

export function showTree(mode: TreeRequest["mode"], historyPath?: string) {
  navigation.dispatchEvent(new CustomEvent<TreeRequest>("show", { detail: { mode, historyPath } }));
}

export function onShowTree(handler: (request: TreeRequest) => void) {
  const listener = (event: Event) => handler((event as CustomEvent<TreeRequest>).detail);
  navigation.addEventListener("show", listener);
  return () => navigation.removeEventListener("show", listener);
}

type WorkspaceAction = "checkout" | "submit";

export function requestWorkspaceAction(action: WorkspaceAction) {
  navigation.dispatchEvent(new Event(action));
}

export function onWorkspaceAction(action: WorkspaceAction, handler: () => void) {
  navigation.addEventListener(action, handler);
  return () => navigation.removeEventListener(action, handler);
}
