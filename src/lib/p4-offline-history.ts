import type { P4Changelist, P4File } from "@/types/p4";
import { normalizeRepoPath } from "./format";

type FileSummary = Pick<P4File, "depotPath"> & Partial<Pick<P4File, "haveRev" | "headRev" | "action" | "rev">>;
type ChangeSummary = Pick<P4Changelist, "id" | "description"> & { files: FileSummary[] };
export type OfflineChanges = { pending: ChangeSummary[]; submitted: ChangeSummary[] };
const maxChanges = 100;
const maxPaths = 200;
const prefix = "p4rrot.history.v1.";

export function rootKeys(namespace: string, root: string) {
  const normalized = normalizeRepoPath(root);
  const key = namespace + normalized;
  return [key, ...Object.keys(localStorage).filter(candidate =>
    candidate !== key && candidate.startsWith(namespace) && normalizeRepoPath(candidate.slice(namespace.length)) === normalized)];
}

const actions = new Set(["add", "edit", "delete", "branch", "integrate", "move/add", "move/delete", "import", "purge", "archive"]);

function pendingFile(file: FileSummary) {
  const summary: FileSummary = { depotPath: file.depotPath };
  for (const key of ["haveRev", "headRev"] as const) {
    const value = file[key];
    if (value !== undefined && Number.isSafeInteger(value) && value >= 0) summary[key] = value;
  }
  if (file.action && actions.has(file.action)) summary.action = file.action;
  if (typeof file.rev === "string" && /^[1-9]\d{0,9}$/.test(file.rev)) summary.rev = file.rev;
  return summary;
}

function summarize(changes: ChangeSummary[], pending = false) {
  let remaining = maxPaths;
  return changes.slice(0, maxChanges).map(({ id, description, files }) => {
    const paths = files.slice(0, remaining).filter(file => file.depotPath.length <= 512);
    remaining -= paths.length;
    return {
      id,
      description: description.length > 1000 ? description.slice(0, 999) + "…" : description,
      files: pending ? paths.map(pendingFile) : paths.map(({ depotPath }) => ({ depotPath })),
    };
  });
}

export function rememberDetail(viewed: ChangeSummary[] = [], detail: ChangeSummary) {
  return summarize([detail, ...viewed.filter(row => row.id !== detail.id)]);
}

export function offlineSnapshot(changes: OfflineChanges, viewed: ChangeSummary[] = []) {
  const details = new Map(viewed.map(row => [row.id, row]));
  const submitted = changes.submitted.slice(0, maxChanges).map(row => {
    const detail = details.get(row.id);
    return detail?.files.length ? { ...row, files: detail.files } : row;
  });
  return { pending: summarize(changes.pending, true), submitted: summarize(submitted) };
}

function historyOwner(root: string) {
  return localStorage.getItem("p4rrot.owner." + normalizeRepoPath(root));
}

export function saveOfflineHistory(root: string, changes: OfflineChanges) {
  const saved = offlineSnapshot(changes);
  const [key, ...aliases] = rootKeys(prefix, root);
  localStorage.setItem(key, JSON.stringify({ ...saved, owner: historyOwner(root) }));
  for (const alias of aliases) localStorage.removeItem(alias);
  return saved;
}

function validList(value: unknown): value is ChangeSummary[] {
  return Array.isArray(value) && value.length <= maxChanges && value.every(item =>
    typeof item?.id === "string" && typeof item.description === "string" &&
    Array.isArray(item.files) && item.files.length <= maxPaths &&
    item.files.every((file: { depotPath?: unknown } | null) => typeof file?.depotPath === "string"));
}

export function loadOfflineHistory(root: string): OfflineChanges | null {
  try {
    const raw = rootKeys(prefix, root).map(key => localStorage.getItem(key)).find(value => value !== null);
    const data = JSON.parse(raw ?? "null");
    if ((data?.owner ?? null) !== historyOwner(root)) return null;
    return validList(data?.pending) && validList(data?.submitted) ? offlineSnapshot(data) : null;
  } catch {
    return null;
  }
}

export function forgetOfflineHistory(root: string) {
  for (const key of rootKeys(prefix, root)) localStorage.removeItem(key);
}
