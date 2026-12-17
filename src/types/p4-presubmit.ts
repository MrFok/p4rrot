import type { P4Connection } from "./p4";

export type ReviewSource = "opened" | "shelved";
export interface ReviewRequest {
  connection: P4Connection;
  changeId: string;
  source: ReviewSource;
  selectedPaths: string[];
  runId: string;
}

export interface ReviewReport {
  snapshotId: string;
  status: "complete_clean" | "complete_with_findings" | "partial" | "empty";
  files: {
    path: string;
    action: string;
    base: number | null;
    excluded: "oversized" | "binary" | "invalid_utf8" | "move_or_integrate" | "stream_spec" | "symlink" | "budget_exceeded" | "missing_file" | "missing_base" | "invalid_path" | "read_failed" | "timeout" | null;
  }[];
  findings: {
    file: number;
    line: number | null;
    severity: "error" | "warning" | "info";
    rule: "secret" | "conflict" | "block" | "unresolved" | "companion";
    evidence: string;
  }[];
}
