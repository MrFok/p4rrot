import type { P4Changelist } from "@/types/p4";

type ChangeSummary = Pick<P4Changelist, "id" | "description"> & { files: { depotPath: string }[] };
export type OfflineChanges = { pending: ChangeSummary[]; submitted: ChangeSummary[] };
const maxChanges = 100;
const maxPaths = 200;
const storageKey = (root: string) => "p4rrot.history.v1." + root;

function summarize(changes: ChangeSummary[]) {
  let remaining = maxPaths;
  return changes.slice(0, maxChanges).map(({ id, description, files }) => {
    const paths = files.slice(0, remaining).filter(file => file.depotPath.length <= 512);
    remaining -= paths.length;
    return {
      id,
      description: description.length > 1000 ? description.slice(0, 999) + "…" : description,
      files: paths.map(({ depotPath }) => ({ depotPath })),
    };
  });
}

export function saveOfflineHistory(root: string, changes: OfflineChanges) {
  const saved = { pending: summarize(changes.pending), submitted: summarize(changes.submitted) };
  localStorage.setItem(storageKey(root), JSON.stringify(saved));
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
    const data = JSON.parse(localStorage.getItem(storageKey(root)) ?? "null");
    return validList(data?.pending) && validList(data?.submitted) ? data : null;
  } catch {
    return null;
  }
}

export function forgetOfflineHistory(root: string) {
  localStorage.removeItem(storageKey(root));
}
