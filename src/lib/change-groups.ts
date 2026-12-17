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
