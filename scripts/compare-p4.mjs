import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { applyPatch, parsePatch } from "diff";
import { p4ComparisonDiff } from "../src/lib/p4-comparison.ts";

const cases = [
  ["replacement", "before\n", "after\n"],
  ["add-newline", "same", "same\n"],
  ["remove-newline", "same\n", "same"],
  ["tabs", "x\t= 1\n", "x=1\n"],
  ["blank-line", "a\n", "a\n\n"],
  ["repeat", "a\nb\na\nb\n", "a\na\nb\n"],
  ["endings", "old\r\n", "old\n"],
  ["empty-before", "", "added\n"],
  ["empty-after", "line\n", ""],
  ["header-text", "-- old\n", "++ new\n"],
  ["unicode", "naïve\n", "café\n"],
  ["two-hunks", "a\n" + "x\n".repeat(18) + "b\n", "c\n" + "x\n".repeat(18) + "d\n"],
  ["reorder", "a\nb\n", "b\na\n"],
];

const prefixes = { add: "+", delete: "-", context: " ", hunk: "", meta: "" };
function changes(patch) {
  return parsePatch(patch).flatMap(file => file.hunks.flatMap(hunk =>
    hunk.lines.filter(line => /^[+\\-]/.test(line))));
}

export async function comparePreviews(root, p4) {
  const names = cases.map(([name]) => name + ".txt");
  for (const side of [1, 2]) {
    if (side === 2) p4(["edit", ...names]);
    await Promise.all(cases.map((row, index) => writeFile(join(root, names[index]), row[side])));
    if (side === 1) p4(["add", "-t", "text", ...names]);
    p4(["submit", "-d", "Diff fixture " + side]);
  }

  for (const file of names) {
    const path = "//depot/" + file;
    const read = rev => p4(["print", "-q", path + "#" + rev]).replaceAll("\r\n", "\n");
    const before = read(1);
    const after = read(2);
    for (const hide of [false, true]) {
      const raw = p4(["diff2", hide ? "-duw" : "-du", path + "#1", path + "#2"]);
      const reference = raw.replaceAll("\r\n", "\n").replace(/^==== [^\n]*\n?/, "");
      const result = p4ComparisonDiff({ kind: "text", path, before, after }, hide);
      assert.equal(result.truncated, false, file);
      const preview = result.lines.map(line => prefixes[line.kind] + line.content + "\n").join("");
      if (file === "reorder.txt") {
        // Multiple shortest edit scripts can describe the same reordering.
        assert.equal(applyPatch(before, reference), after, file);
        assert.equal(applyPatch(before, preview), after, file);
      } else {
        assert.deepEqual(changes(preview), changes(reference), file + (hide ? " -duw" : " -du"));
      }
    }
  }
  console.log(names.length + " file pairs checked with p4 diff2 in both whitespace modes.");
}
