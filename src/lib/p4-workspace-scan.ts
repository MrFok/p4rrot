import { joinRoot } from "./file-search";
import { activityApi } from "./activity";
import { normalizeRepoPath, pathsIgnoreCase, sameRepoPath } from "@/lib/format";
import { rootKeys } from "./p4-offline-history";
import type { P4Connection } from "@/types/p4";

function containsFolder(parent: string, folder: string) {
  const prefix = normalizeRepoPath(parent);
  const path = normalizeRepoPath(folder);
  const separator = pathsIgnoreCase() ? "\\" : "/";
  return path === prefix || path.startsWith(prefix.endsWith(separator) ? prefix : prefix + separator);
}

/** A recursive scan needs each subtree only once. Reject the entire pick if any folder is outside. */
export function addScanFolders(root: string, current: string[], chosen: string[]): string[] | null {
  const separator = pathsIgnoreCase() ? "\\" : "/";
  if (!root || chosen.some(path => !containsFolder(root, path) || normalizeRepoPath(path).split(separator).includes(".."))) return null;
  let folders = [...current];
  for (const path of chosen) {
    if (folders.some(parent => containsFolder(parent, path))) continue;
    folders = folders.filter(child => !containsFolder(path, child));
    folders.push(path);
  }
  return folders;
}

export async function abortableScan<T>(signal: AbortSignal, id: string, read: () => Promise<T>) {
  signal.throwIfAborted();
  const abort = () => { void activityApi.cancel(id).catch(() => {}); };
  signal.addEventListener("abort", abort, {once: true});
  try {
    return await read();
  } finally {
    signal.removeEventListener("abort", abort);
  }
}

type Owner = Pick<P4Connection, "root" | "port" | "user" | "client"> &
  Partial<Pick<P4Connection, "server" | "charset" | "stream">>;
type Workspace = Owner | string;
type Reminder = "edits" | "review";

const changed = new EventTarget();
const editingRoots = new Set<string>();

export function offlineEditPending(root: string) {
  return editingRoots.has(normalizeRepoPath(root));
}

export function beginOfflineEdit(root: string) {
  const key = normalizeRepoPath(root);
  if (editingRoots.has(key)) return null;
  editingRoots.add(key);
  changed.dispatchEvent(new Event("change"));
  return () => {
    editingRoots.delete(key);
    changed.dispatchEvent(new Event("change"));
  };
}

const rootOf = (workspace: Workspace) => typeof workspace === "string" ? workspace : workspace.root;

export function watchOfflineEdits(listener: () => void) {
  changed.addEventListener("change", listener);
  return () => changed.removeEventListener("change", listener);
}

export function offlineWorkspace(root: string): Workspace {
  try {
    const raw = localStorage.getItem("p4rrot.owner." + normalizeRepoPath(root));
    const owner = JSON.parse(raw ?? "null");
    if (owner && [owner.port, owner.user, owner.client].every(value => typeof value === "string" && value)) {
      const { port, user, client, server, charset, stream } = owner;
      return { root, port, user, client, server, charset, stream };
    }
  } catch {
    return root;
  }
  return root;
}

export function enterOffline(root: string, connection?: Owner) {
  const key = normalizeRepoPath(root);
  const ownerKey = "p4rrot.owner." + key;
  if (connection && sameRepoPath(connection.root, root)) {
    const {port, user, client, server, charset, stream} = connection;
    localStorage.setItem(ownerKey, JSON.stringify({port, user, client, server, charset, stream}));
  } else localStorage.removeItem(ownerKey);
  localStorage.setItem("p4rrot.offline.p4:" + key, "1");
}

function keys(kind: Reminder, workspace: Workspace) {
  const prefix = "p4rrot." + kind + ".";
  const root = normalizeRepoPath(rootOf(workspace));
  if (typeof workspace === "string") return [prefix + "unbound." + root, ...rootKeys(prefix, root)];
  return [prefix + JSON.stringify([workspace.port, workspace.user, workspace.client, root])];
}

function read(kind: Reminder, workspace: Workspace): string[] {
  return keys(kind, workspace).flatMap(key => {
    try {
      const values: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
      return Array.isArray(values) ? values.filter(value => typeof value === "string") : [];
    } catch {
      return [];
    }
  });
}

function write(kind: Reminder, workspace: Workspace, paths: string[]) {
  const [key, ...aliases] = keys(kind, workspace);
  if (paths.length) localStorage.setItem(key, JSON.stringify(paths));
  else localStorage.removeItem(key);
  for (const alias of aliases) localStorage.removeItem(alias);
  changed.dispatchEvent(new Event("change"));
}

export function offlineFiles(workspace: Workspace): string[] {
  return read("edits", workspace).filter(path => path.split(/[/\\]/).every(part =>
    part && part !== "." && part !== ".." && !part.includes(":")));
}

export function rememberOfflineFile(workspace: Workspace, path: string) {
  const files = offlineFiles(workspace);
  if (!files.some(file => sameRepoPath(file, path))) files.push(path);
  write("edits", workspace, files);
  return files;
}

export function offlineFolders(workspace: Workspace): string[] {
  const root = rootOf(workspace);
  const folders = offlineFiles(workspace).map(path => joinRoot(root, path.split(/[/\\]/).slice(0, -1).join("/")));
  return addScanFolders(root, [], [...read("review", workspace), ...new Set(folders)]) ?? [];
}

export function rememberOfflineFolder(workspace: Workspace, folder: string) {
  const root = rootOf(workspace);
  const paths = addScanFolders(root, read("review", workspace), [joinRoot(root, folder)]);
  if (paths) write("review", workspace, paths);
}

export function assignOfflineReminders(owner: Owner) {
  const {root} = owner;
  const folders = addScanFolders(root, read("review", owner), read("review", root));
  if (!folders) return;
  write("review", owner, folders);
  write("edits", owner, [...new Set([...offlineFiles(owner), ...offlineFiles(root)])]);
  write("review", root, []);
  write("edits", root, []);
}

export function forgetOfflineFolders(workspace: Workspace, reviewed: string[], scanned = offlineFiles(workspace)) {
  const root = rootOf(workspace);
  const covered = (folder: string) => reviewed.some(path => containsFolder(path, folder));
  const files = new Set(scanned);
  write("edits", workspace, offlineFiles(workspace).filter(file => !files.has(file) || !covered(joinRoot(root, file))));
  write("review", workspace, read("review", workspace).filter(folder => !covered(folder)));
}

export function retireReconciledFiles(workspace: Workspace, reconciled: string[], completed: string[]) {
  const root = rootOf(workspace);
  const files = new Set(reconciled.map(normalizeRepoPath));
  write("edits", workspace, offlineFiles(workspace).filter(file => !files.has(normalizeRepoPath(joinRoot(root, file)))));
  if (completed.length) {
    write("review", workspace, read("review", workspace).filter(folder => !completed.some(path => containsFolder(path, folder))));
  }
}
