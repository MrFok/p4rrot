import type { P4Connection, P4Describe, P4JobDetail, P4JobPage } from "@/types/p4";
import { createP4ReadCache } from "./p4-read-cache";

const lifetime = 30_000;
const titles = createP4ReadCache<string | undefined>(128, lifetime, Boolean);
export const submittedJobs = createP4ReadCache<P4JobPage>(32, lifetime);
export const jobDetail = createP4ReadCache<P4JobDetail>(32, lifetime, job => job.description.length <= 64 * 1024);
export const jobChanges = createP4ReadCache<string[]>(32, lifetime);
export const descriptions = createP4ReadCache<P4Describe>(12, lifetime, ({ change }) =>
  change.status === "submitted" && change.files.length <= 1000 && change.description.length <= 64 * 1024);

export function invalidateJobs(connection: P4Connection, serverWide = false) {
  for (const cache of [titles, submittedJobs, jobDetail, jobChanges, descriptions]) {
    cache.invalidate(connection, serverWide);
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
