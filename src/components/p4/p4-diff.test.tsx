// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { p4ComparisonDiff } from "@/lib/p4-comparison";
import { TooltipProvider } from "@/components/ui/tooltip";
import { diffLabels } from "./p4-diff-labels";
import { P4Diff } from "./p4-diff";
import { setLanguagePreference, t } from "@/i18n";

vi.mock("./p4-image-diff", () => ({ P4ImageDiff: () => <div>Image comparison</div> }));
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => ({ connection: null }) }));
const workspace = vi.hoisted(() => ({
  prefs: { diffSplit: false, diffCompact: false, diffIgnoreWhitespace: true },
  setDiffOptions: vi.fn(),
}));
vi.mock("@/state/workspace-context", () => ({
  useWorkspacePick: () => workspace,
  useWorkspaceSelect: (select: (state: typeof workspace) => unknown) => select(workspace),
}));

it("distinguishes synced, shelved, and submitted versions without inventing a workspace revision", () => {
  setLanguagePreference("en");
  const path = "//depot/a";
  const diff = { ...p4ComparisonDiff({ kind: "text", path, before: "one", after: "two" }), baseRevision: 19 };
  expect(diffLabels({ kind: "opened", path }, diff, "52")).toEqual(["Synced #19", "Workspace file · CL 52"]);
  expect(diffLabels({ kind: "shelf", path, changeId: "52" }, diff)).toEqual(["Shelf base #19", "Shelf CL 52"]);
  expect(diffLabels({ kind: "revision", path, revision: "22" }, diff, "50")).toEqual(["#21", "#22 · CL 50"]);
  expect(diffLabels({ kind: "revision", path, revision: "1" }, diff)).toEqual(["No prior file", "#1"]);
});

it("hides the previous file actions while a new selection loads", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    const diff = p4ComparisonDiff({ kind: "text", path: "old.txt", before: "a", after: "b" });
    await act(async () => root.render(<TooltipProvider>
      <P4Diff loading empty="None" diff={diff} fileSource={{ kind: "opened", path: "new.txt" }} />
    </TooltipProvider>));
    expect(node.querySelector("button")).toBeNull();
    expect(node.textContent).not.toContain("old.txt");
  } finally {
    await act(async () => root.unmount());
  }
});

it("offers retry instead of an empty diff after a read failure", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  const retry = vi.fn();
  await act(async () => root.render(<P4Diff loading={false} diff={null} empty="No differences" error="Read failed" onRetry={retry} />));
  expect(node.querySelector('[role="alert"]')?.textContent).toContain("Read failed");
  expect(node.textContent).not.toContain("No differences");
  node.querySelector("button")!.click();
  expect(retry).toHaveBeenCalledOnce();
  await act(async () => root.unmount());
});

it("shows the workspace preview status in the current app language", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    for (const reason of ["missing", "permissionDenied", "unreadable"] as const) {
      await act(async () => {
        setLanguagePreference("en");
        root.render(<P4Diff loading={false} diff={{ unavailable: reason }} empty="No differences" />);
      });
      const english = node.textContent;
      expect(english).toBe(t(`p4.previewUnavailable.${reason}`, { lng: "en" }));
      await act(async () => setLanguagePreference("zh-CN"));
      expect(node.textContent).toBe(t(`p4.previewUnavailable.${reason}`, { lng: "zh-CN" }));
      expect(node.textContent).not.toBe(english);
    }
  } finally {
    await act(async () => root.unmount());
    setLanguagePreference("system");
  }
});

it("copies the full selected pending path even when the diff has a shorter label", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  const node = document.createElement("div");
  const root = createRoot(node);
  const path = "//depot/project/src/file.ts";
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    await act(async () => root.render(<TooltipProvider><P4Diff
      fileSource={{ kind: "opened", path }}
      diff={{ path: "src/file.ts", oldPath: null, binary: false, truncated: false, lines: [] }}
      loading={false}
      empty="None"
    /></TooltipProvider>));
    const copy = node.querySelector<HTMLButtonElement>('[aria-label="Copy path"]')!;
    expect(copy.textContent).toBe("file.ts");
    await act(async () => copy.click());
    expect(writeText).toHaveBeenCalledExactlyOnceWith(path);
  } finally {
    Reflect.deleteProperty(navigator, "clipboard");
    await act(async () => root.unmount());
  }
});

it("distinguishes identical, truncated, image and binary previews", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  const node = document.createElement("div");
  const root = createRoot(node);
  async function render(path: string, binary: boolean, truncated = false) {
    await act(async () => root.render(<TooltipProvider><P4Diff loading={false} empty="None" fileSource={{ kind: "opened", path }}
      diff={{ path, binary, oldPath: null, truncated, lines: [] }} /></TooltipProvider>));
  }
  try {
    workspace.prefs.diffCompact = true;
    await render("file.txt", false);
    expect(node.textContent).toContain(t("p4.noTextDifferences"));
    expect(node.textContent).toContain(t("p4.workspaceFile"));
    expect(node.querySelector('[aria-label="Compact"]')).not.toBeNull();
    await render("file.bin", true);
    expect(node.textContent).toContain(t("p4.binaryFile"));
    expect(node.textContent).toContain(t("p4.workspaceFile"));
    expect(node.querySelector('[aria-label="Compact"]')).toBeNull();
    await render("file.png", true, true);
    expect(node.textContent).toContain("Image comparison");
    expect(node.querySelector('[role="alert"]')?.textContent).toContain("incomplete");
    expect(node.querySelector('[aria-label="Compact"]')).toBeNull();
  } finally {
    workspace.prefs.diffCompact = false;
    await act(async () => root.unmount());
  }
});

it("keeps revision captions and reveals only available context between distant patches", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const node = document.createElement("div");
  const root = createRoot(node);
  const lines = Array.from({ length: 3000 }, (_, i) => "context-" + i);
  const before = lines.join("\n");
  lines[10] = "first edit";
  lines[2900] = "second edit";
  const diff = p4ComparisonDiff({ kind: "text", path: "file.txt", before, after: lines.join("\n") });
  try {
    const render = () => act(async () => root.render(<TooltipProvider><P4Diff loading={false} empty="None" diff={diff} captions={["#2", "#8"]} /></TooltipProvider>));
    await render();
    node.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!.scrollTo = vi.fn();
    await act(async () => node.querySelector<HTMLButtonElement>('[aria-label="Compact"]')!.click());
    expect(workspace.setDiffOptions).toHaveBeenCalledWith({ compact: true });
    workspace.prefs.diffCompact = true;
    await render();
    expect(node.textContent).toContain("#2");
    expect(node.textContent).toContain("#8");
    expect(node.textContent).toContain("Hunk 1 of 2");
    expect(node.textContent).not.toContain("context-12");
    await act(async () => node.querySelectorAll<HTMLButtonElement>("pre button")[1].click());
    expect(node.textContent).toContain("context-12");
    await act(async () => node.querySelector<HTMLButtonElement>('[aria-label="Next hunk"]')!.click());
    expect(node.textContent).toContain("Hunk 2 of 2");
  } finally {
    await act(async () => root.unmount());
    workspace.prefs.diffCompact = false;
    vi.unstubAllGlobals();
  }
});
