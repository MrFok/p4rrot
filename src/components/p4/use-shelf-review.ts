import { useEffect, useState } from "react";
import type { PendingShelf } from "@/state/p4-session";

export function useShelfReview(
  request: object | null | undefined,
  ids: string[],
  shelves: Record<string, PendingShelf>,
  load: (id: string) => Promise<void>,
) {
  const [review, setReview] = useState({ request, fingerprints: new Map<string, string>() });
  const fingerprints = review.request === request ? review.fingerprints : new Map<string, string>();
  const missing = ids.find(id => !shelves[id] || shelves[id].status === "loading");
  const next = missing && !shelves[missing] ? missing : undefined;
  useEffect(() => {
    if (next) void load(next);
  }, [next, load]);

  let failed = false;
  let additions: Map<string, string> | undefined;
  for (const id of ids) {
    const shelf = shelves[id];
    if (!shelf || shelf.status === "loading") continue;
    const value = shelf.status === "ready" && shelf.detail.shelfFingerprint;
    if (!value || (fingerprints.has(id) && fingerprints.get(id) !== value)) {
      failed = true;
      break;
    }
    if (!fingerprints.has(id)) {
      additions ??= new Map(fingerprints);
      additions.set(id, value);
    }
  }
  if (review.request !== request || additions) setReview({ request, fingerprints: additions ?? fingerprints });
  return { failed, ready: !failed && !missing && !additions, fingerprints };
}
