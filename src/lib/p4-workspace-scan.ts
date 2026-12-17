import { joinRoot } from "./file-search";
import { activityApi } from "./activity";
import { normalizeRepoPath, pathsIgnoreCase } from "@/lib/format";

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

function offlineKey(root: string) {
  return "p4rrot.review." + normalizeRepoPath(root);
}

const changed = new EventTarget();
const fileKey = (root: string) => "p4rrot.edits." + normalizeRepoPath(root);

export function watchOfflineEdits(listener: () => void) {
  changed.addEventListener("change", listener);
  return () => changed.removeEventListener("change", listener);
}

export function offlineFiles(root: string): string[] {
  try {
    const paths: unknown = JSON.parse(localStorage.getItem(fileKey(root)) ?? "[]");
    return Array.isArray(paths) ? paths.filter(path => typeof path === "string" &&
      path.split(/[/\\]/).every(part => part && part !== "." && part !== ".." && !part.includes(":"))) : [];
  } catch {
    return [];
  }
}

function storeEdits(root: string, files: string[]) {
  if (files.length) localStorage.setItem(fileKey(root), JSON.stringify(files));
  else localStorage.removeItem(fileKey(root));
  changed.dispatchEvent(new Event("change"));
}

export function rememberOfflineFile(root: string, path: string) {
  const files = offlineFiles(root);
  if (!files.includes(path)) files.push(path);
  storeEdits(root, files);
  return files;
}

export function offlineFolders(root: string): string[] {
  try {
    const paths: unknown = JSON.parse(localStorage.getItem(offlineKey(root)) ?? "[]");
    if (!Array.isArray(paths) || !paths.every(value => typeof value === "string")) return [];
    const folders = offlineFiles(root).map(path => {
      const parent = path.split(/[/\\]/).slice(0, -1).join("/");
      return parent ? joinRoot(root, parent) : root;
    });
    return addScanFolders(root, [], [...paths, ...new Set(folders)]) ?? [];
  } catch {
    return [];
  }
}

export function rememberOfflineFolder(root: string, folder: string) {
  const path = folder ? joinRoot(root, folder) : root;
  const paths = addScanFolders(root, offlineFolders(root), [path]);
  if (paths) localStorage.setItem(offlineKey(root), JSON.stringify(paths));
}

export function forgetOfflineFolders(root: string, reviewed: string[]) {
  const remaining = offlineFolders(root).filter(folder => !reviewed.some(path => containsFolder(path, folder)));
  if (remaining.length) localStorage.setItem(offlineKey(root), JSON.stringify(remaining));
  else localStorage.removeItem(offlineKey(root));
  storeEdits(root, offlineFiles(root).filter(file => !reviewed.some(path => containsFolder(path, joinRoot(root, file)))));
}
