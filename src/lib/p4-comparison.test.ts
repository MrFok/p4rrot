import { describe, expect, it } from "vitest";
import { p4ComparisonDiff } from "@/lib/p4-comparison";

describe("P4 workspace comparison", () => {
  it("preserves comparison direction and correct line numbers", () => {
    const diff = p4ComparisonDiff({ kind: "text", path: "//depot/file.txt", before: "shared\nold\n", after: "shared\nnew\n" });
    expect(diff.lines).toContainEqual({ kind: "delete", content: "old", oldLineno: 2, newLineno: null });
    expect(diff.lines).toContainEqual({ kind: "add", content: "new", oldLineno: null, newLineno: 2 });
    expect(p4ComparisonDiff({ kind: "text", path: diff.path, before: "new\n", after: "old\n" }).lines.some((line) => line.kind === "delete" && line.content === "new")).toBe(true);
  });
  it("does not report identical files as changed and preserves missing-newline metadata", () => {
    expect(p4ComparisonDiff({ kind: "text", path: "file", before: "same", after: "same" }).lines).toEqual([]);
    expect(p4ComparisonDiff({ kind: "text", path: "file", before: "same", after: "same\n" }).lines.some((line) => line.kind === "meta")).toBe(true);
  });
  it("ignores a missing final newline only with whitespace hidden", () => {
    const change = { kind: "text" as const, path: "file", before: "same", after: "same\n" };
    expect(p4ComparisonDiff(change, true).lines).toEqual([]);
    expect(p4ComparisonDiff({ ...change, after: "same\n\n" }, true).lines.some(line => line.kind === "add")).toBe(true);
  });

  it("reconstructs the exact target across empty, repeated and unterminated lines", () => {
    const texts = [
      "", "\n", "\n\n", " ", "a", "a\n", "a\nb\n", "b\na\n", "a\nb\na\nb\n",
      "x\t= 1;\n", "-- old\n++ new\n", "café\n", String.fromCharCode(0xfeff) + "text\n",
    ];
    for (const before of texts) {
      for (const after of texts) {
        const result = p4ComparisonDiff({ kind: "text", path: "file", before, after });
        const lines = before.split(/(?<=\n)/);
        const removals = result.lines.filter(line => line.kind === "delete");
        for (const line of removals.reverse()) {
          const [removed] = lines.splice(line.oldLineno! - 1, 1);
          expect(removed.replace(/\n$/, "")).toBe(line.content);
        }
        result.lines.forEach((line, index) => {
          if (line.kind !== "add") return;
          const ending = result.lines[index + 1]?.kind === "meta" ? "" : "\n";
          lines.splice(line.newLineno! - 1, 0, line.content + ending);
        });
        expect(lines.join(""), JSON.stringify({ before, after })).toBe(after);
      }
    }
  });

  it("bounds rendered output for large edits", () => {
    const result = p4ComparisonDiff({ kind: "text", path: "file", before: "", after: "added\n".repeat(6000) });
    expect(result.truncated).toBe(true); expect(result.lines.length).toBeLessThanOrEqual(4000);
  });
  it("ignores whitespace edits without hiding content edits or changing line numbers", () => {
    const result = {kind:"text" as const, path:"file", before:"const x = 1;\r\nold\r\n", after:"  const x=1;\nnew\n"};
    const filtered = p4ComparisonDiff(result, true);
    expect(filtered.lines.filter(line => line.kind === "delete").map(line => line.content)).toEqual(["old\r"]);
    expect(filtered.lines).toContainEqual({kind:"add",content:"new",oldLineno:null,newLineno:2});
    expect(p4ComparisonDiff({...result, after:"const x=1;\nold\n"}, true).lines).toEqual([]);
    expect(p4ComparisonDiff({kind:"text",path:"file",before:"x\n",after:"x\n\n"}, true).lines.some(line => line.kind === "add")).toBe(true);
  });
});
