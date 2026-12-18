import type { P4Changelist, P4File } from "@/types/p4";

export function pendingUser(change: P4Changelist, defaultUser = "") {
  return change.user || (change.id === "default" ? defaultUser : "");
}

export function filterPendingChanges(
  changes: P4Changelist[],
  filter: string,
  shelfFiles?: (id: string) => P4File[],
  defaultUser?: string,
) {
  const term = filter.trim().toLowerCase();
  if (!term) return changes;
  if (term.startsWith("#")) return changes.filter(change => change.id === term.slice(1));

  const matches = (file: P4File) =>
    file.depotPath.toLowerCase().includes(term) || file.localPath?.toLowerCase().includes(term);
  return changes.filter(change =>
    change.id.includes(term) || pendingUser(change, defaultUser).toLowerCase().includes(term) ||
    change.description.toLowerCase().includes(term) ||
    change.files.some(matches) || shelfFiles?.(change.id).some(matches),
  );
}
