import { useLayoutEffect, useState } from "react";
import { watchJobs } from "@/lib/p4-job-cache";
import type { P4Connection } from "@/types/p4";

export function useJobRefresh(connection: P4Connection) {
  const [refresh, setRefresh] = useState({ version: 0, blocked: false });
  useLayoutEffect(() => watchJobs(connection, reason => {
    setRefresh(current => ({ version: current.version + 1, blocked: reason === "access" }));
  }), [connection]);
  return refresh;
}
