// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { DiffCode } from "@/components/diff-code";
import { P4Blame } from "@/components/p4/p4-blame";
import { TooltipProvider } from "@/components/ui/tooltip";
import { CodeFontContext } from "@/lib/code-font";

const annotate = async () => [{ line: 1, content: "sample", change: "1", user: "test" }];
vi.mock("@/state/p4-context", () => ({ useP4: () => ({ annotate }) }));
vi.mock("@/components/revision-meta", () => ({ AuthorName: () => null, ExactTime: () => null }));

it("updates diff-code and p4-blame metrics on font changes", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const node = document.createElement("div");
  const root = createRoot(node);
  const lines = [{ kind: "context", content: "sample", oldLineno: 1, newLineno: 1 }];
  try {
    for (const codeFontSize of [11, 18]) {
      await act(async () => root.render(<TooltipProvider>
        <CodeFontContext.Provider value={{ codeFontFamily: "Consolas", codeFontSize }}>
          <DiffCode diff={{ path: "sample.txt", oldPath: null, binary: false, truncated: false, lines }} />
          <P4Blame revision={{ depotPath: "//sample.txt", rev: "1", change: "1", user: "test", action: "add", time: 0, description: "" }} openChange={() => {}} />
        </CodeFontContext.Provider>
      </TooltipProvider>));
      const pre = node.querySelector("pre")!;
      const code = node.querySelector("code")!;
      expect(pre.style.fontFamily).toContain("Consolas");
      expect(pre.style.lineHeight).toBe(`${codeFontSize + 8}px`);
      expect(code.style.fontFamily).toContain("Consolas");
      expect(code.style.fontSize).toBe(`${codeFontSize}px`);
      expect(code.parentElement!.style.height).toBe(`${codeFontSize + 12}px`);
    }
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
