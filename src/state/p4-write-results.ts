import { errorCode } from "@/lib/native-error";
import type { P4Changelist, P4SyncSummary, SubmitSelection } from "@/types/p4";

type Status = "completed" | "skipped" | "failed" | "unknown";

export interface WriteTarget {
  path: string;
  status: Status;
  step?: string;
  openedIn?: string;
}

export interface WriteResult {
  operation: string;
  diagnostic: string;
  targets: WriteTarget[];
  refreshError?: string;
  unchecked?: boolean;
}

export interface WriteStep {
  label: string;
  paths: string[];
  run?: () => Promise<void>;
}

function rejectedStatus(error: unknown): Status {
  const code = errorCode(error);
  return code === "staleReview" || code === "p4Missing" ? "failed" : "unknown";
}

export function rejectedPaths(paths: string[], error: unknown): WriteTarget[] {
  const status = rejectedStatus(error);
  return paths.map(path => ({ path, status }));
}

export function interruptedSync(paths: string[], output: P4SyncSummary): WriteTarget[] {
  const [start, end] = output.interruptedBatch ?? [0, paths.length];
  const warnings = Object.values(output.warnings).some(count => count > 0);
  return paths.map((path, index) => ({
    path,
    status: index >= end ? "skipped" : index < start && !warnings ? "completed" : "unknown",
  }));
}

export function submitTargets(selection: SubmitSelection, error: unknown): WriteTarget[] {
  const checked = new Set(selection.selectedPaths);
  const status = rejectedStatus(error);
  return selection.expectedPaths.map(path => ({ path, status: checked.has(path) ? status : "skipped" }));
}

export async function runWriteSteps(steps: WriteStep[]) {
  for (const [stopped, step] of steps.entries()) {
    if (!step.run) continue;
    try {
      await step.run();
    } catch (error) {
      const targets = steps.flatMap<WriteTarget>(({ label, paths, run }, index) => {
        const status = !run || index > stopped ? "skipped" : index < stopped ? "completed" : rejectedStatus(error);
        return paths.map(path => ({ path, step: label, status }));
      });
      return { error, targets };
    }
  }
  return null;
}

export function withOpenedLocations(targets: WriteTarget[], pending: P4Changelist[]): WriteTarget[] {
  const requested = new Set(targets.map(target => target.path));
  const locations = new Map<string, string | undefined>();
  for (const { id, files } of pending) {
    for (const file of files) {
      if (file.shelved) continue;
      for (const path of [file.depotPath, file.localPath]) {
        if (!path || !requested.has(path)) continue;
        if (!locations.has(path)) locations.set(path, id);
        else if (locations.get(path) !== id) locations.set(path, undefined);
      }
    }
  }
  return targets.map(target => ({ ...target, openedIn: locations.get(target.path) }));
}
