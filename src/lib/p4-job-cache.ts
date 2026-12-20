import type { P4Connection, P4Describe, P4JobDetail, P4JobPage } from "@/types/p4";
import { cacheOwner, createP4ReadCache, matchesOwner, type ReadScope } from "./p4-read-cache";

const lifetime = 30_000;
const staleMs = 90_000;
export const titles = createP4ReadCache<string | undefined>(128, lifetime, title => !!title && title.length <= 1024, staleMs);
export const submittedJobs = createP4ReadCache<P4JobPage>(32, lifetime, page =>
  page.jobs.length <= 50 && page.jobs.every(job => job.id.length + job.description.length + job.status.length <= 2048), staleMs);
export const jobDetail = createP4ReadCache<P4JobDetail>(32, lifetime, job => job.description.length <= 64 * 1024);
export const jobChanges = createP4ReadCache<string[]>(32, lifetime);
export const descriptions = createP4ReadCache<P4Describe>(12, lifetime, ({ change }) =>
  change.status === "submitted" && change.files.length <= 1000 && change.description.length <= 64 * 1024);

type Invalidation = "refresh" | "access";
const listeners = new Set<ReturnType<typeof cacheOwner> & { notify: (reason: Invalidation) => void }>();

export function watchJobs(connection: P4Connection, notify: (reason: Invalidation) => void) {
  const listener = { ...cacheOwner(connection), notify };
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function invalidateJobs(connection: P4Connection, scope: ReadScope = "workspace", reason: Invalidation = "refresh") {
  for (const cache of [titles, submittedJobs, jobDetail, jobChanges, descriptions]) {
    cache.invalidate(connection, scope);
  }
  const matches = matchesOwner(connection, scope);
  for (const listener of [...listeners]) {
    if (matches(listener)) listener.notify(reason);
  }
}

export async function readJobTitles(connection: P4Connection, ids: string[], search: (query: string) => Promise<P4JobPage>) {
  const missing: string[] = [];
  // Start one search after all cache misses in this batch have registered.
  let batch: Promise<P4JobPage> | undefined;
  const reads = ids.map(id => titles.read(connection, id, async () => {
    missing.push(id);
    batch ??= Promise.resolve().then(() => search(missing.join("|")));
    return (await batch).jobs.find(job => job.id === id)?.description;
  }));
  const results = await Promise.allSettled(reads);
  return results.flatMap((result, i) =>
    result.status === "fulfilled" && result.value ? [[ids[i], result.value] as const] : []);
}
