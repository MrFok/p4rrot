import { expect, it } from "vitest";
import { diffChunks } from "./diff-chunks";
import { p4ComparisonDiff } from "./p4-comparison";
import type { FileDiff } from "@/types/diff";

const file: FileDiff = { path: "a.txt", oldPath: null, lines: [], truncated: false, binary: false };
function line(kind: string, n: number) {
  return { kind, content: String(n), oldLineno: kind === "add" ? null : n, newLineno: kind === "delete" ? null : n };
}

it("keeps hunk identities across expansion, search and full view", () => {
  const lines = Array.from({ length: 3010 }, (_, i) => line(i === 4 || i === 3005 ? "add" : "context", i));
  const diff = { ...file, lines };
  const compact = diffChunks(diff);
  expect(compact.hunks.map(h => h.line)).toEqual([4, 3005]);
  expect(compact.rows.filter(row => row.kind === "gap")).toEqual([
    { kind: "gap", start: 0, count: 3 },
    { kind: "gap", start: 6, count: 2998 },
    { kind: "gap", start: 3007, count: 3 },
  ]);
  const expanded = diffChunks(diff, new Map([[6, 20], [26, 20]]), 1250);
  expect(expanded.rows).toContainEqual({ kind: "pair", left: 1250, right: 1250 });
  expect(expanded.rows).toContainEqual({ kind: "gap", start: 46, count: 1204 });
  for (const hunk of expanded.hunks) expect(expanded.rows[hunk.compactRow]).toEqual(expanded.full[hunk.splitRow]);
});

it("keeps missing newline notes on their originating sides for uneven edits", () => {
  const { rows } = diffChunks({ ...file, lines: ["delete", "delete", "meta", "add", "meta"].map(line) });
  expect(rows).toEqual([
    { kind: "pair", left: 0, right: 3 },
    { kind: "pair", left: null, right: 4 },
    { kind: "pair", left: 1, right: null },
    { kind: "pair", left: 2, right: null },
  ]);
});

it("uses the current whitespace comparison and never invents changes", () => {
  const pair = { kind: "text" as const, path: file.path, before: "a b\n", after: "ab\n" };
  expect(diffChunks(p4ComparisonDiff(pair)).hunks).toHaveLength(1);
  for (const diff of [file, { ...file, lines: [line("context", 1)] }, { ...file, binary: true }, p4ComparisonDiff(pair, true)]) {
    expect(diffChunks(diff).hunks).toEqual([]);
  }
});
