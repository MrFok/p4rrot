import { splitRows, type SplitRow } from "./diff-select";
import type { FileDiff } from "@/types/diff";

export type ContextGap = { kind: "gap"; start: number; count: number };
export type ReviewRow = SplitRow | ContextGap;
export type ExpandDirection = "above" | "below" | "all";
export const CONTEXT_STEP = 20;

export function expandContext(gap: ContextGap, direction: ExpandDirection) {
  const count = direction === "all" ? gap.count : Math.min(gap.count, CONTEXT_STEP);
  const start = direction === "above" ? gap.start + gap.count - count : gap.start;
  return { start, count };
}

export interface ReviewHunk {
  line: number;
  splitRow: number;
  compactRow: number;
}

export function diffChunks(diff: FileDiff, expanded: ReadonlyMap<number, number> = new Map(), match?: number) {
  const full = diff.binary ? [] : splitRows(diff.lines);
  const rows: ReviewRow[] = [];
  const hunks: ReviewHunk[] = [];
  const context = (row: SplitRow | undefined) =>
    row?.kind === "pair" && row.left !== null && diff.lines[row.left].kind === "context";
  let header: number | undefined;
  let separate = true;
  for (let i = 0; i < full.length;) {
    const row = full[i];
    if (row.kind === "hunk") {
      header = i++;
      separate = true;
      rows.push(row);
      continue;
    }
    if (context(row)) {
      const first = i;
      while (context(full[i])) i++;
      const leading = first === 0 || full[first - 1].kind === "hunk";
      const trailing = i === full.length || full[i].kind === "hunk";
      const start = first + (leading ? 0 : 1);
      const end = i - (trailing ? 0 : 1);
      if (end <= start) {
        rows.push(...full.slice(first, i));
        continue;
      }
      separate = true;
      let revealUntil = start;
      for (let j = first; j < i; j++) {
        const item = full[j];
        revealUntil = Math.max(revealUntil, j + (expanded.get(j) ?? 0));
        if (j < revealUntil || j >= end || (item.kind === "pair" && item.left === match)) {
          rows.push(item);
        } else {
          const last = rows.at(-1);
          if (last?.kind === "gap") last.count++;
          else rows.push({ kind: "gap", start: j, count: 1 });
        }
      }
      continue;
    }
    const line = row.left ?? row.right;
    if (separate && line !== null && diff.lines[line].kind !== "meta") {
      const head = header === undefined ? null : full[header];
      hunks.push({
        line: head?.kind === "hunk" ? head.index : line,
        splitRow: header ?? i,
        compactRow: rows.length,
      });
      separate = false;
      header = undefined;
    }
    rows.push(row);
    i++;
  }
  return { rows, hunks, full };
}
