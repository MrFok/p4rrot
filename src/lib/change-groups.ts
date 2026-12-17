export function groupByIssue<T extends { description: string }>(changes: T[]) {
  const groups = new Map<string, T[]>();
  const unlinked: T[] = [];
  for (const change of changes) {
    const key = change.description.match(/\b[A-Z][A-Z0-9_]+-[1-9]\d*\b/)?.[0];
    if (!key) {
      unlinked.push(change);
      continue;
    }
    const group = groups.get(key);
    if (group) group.push(change);
    else groups.set(key, [change]);
  }
  const result: { key: string | null; changes: T[] }[] = Array.from(groups, ([key, changes]) => ({ key, changes }));
  if (unlinked.length) result.push({ key: null, changes: unlinked });
  return result;
}

export function pendingGroups<T extends { id: string; description: string; files: { depotPath: string; localPath: string }[] }>(
  changes: T[], filter: string, grouped: boolean,
  shelfFiles?: (id: string) => T["files"],
) {
  const term = filter.trim().toLowerCase();
  const visible = !term ? changes : changes.filter(change => {
    if (term.startsWith("#")) return change.id === term.slice(1);
    const matches = (file: T["files"][number]) =>
      file.depotPath.toLowerCase().includes(term) || file.localPath?.toLowerCase().includes(term);
    return change.id.includes(term) || change.description.toLowerCase().includes(term) ||
      change.files.some(matches) || shelfFiles?.(change.id).some(matches);
  });
  return grouped ? groupByIssue(visible) : visible.length ? [{ key: null, changes: visible }] : [];
}
