import { normalizeRepoPath, pathsIgnoreCase } from "@/lib/format";
import { relativeToRoot } from "@/lib/p4";

export const localNavigation = new Map<string, string>();

export function localPath(root: string, file: string) {
  const path = relativeToRoot(root, file);
  return pathsIgnoreCase() ? path.replace(/\//g, "\\") : path;
}

export function rememberSelection(root: string, file: string | null) {
  localNavigation.set(normalizeRepoPath(root), file ? localPath(root, file) : "");
}
