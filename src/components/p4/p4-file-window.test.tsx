// @vitest-environment jsdom
import { act, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { TooltipProvider } from "@/components/ui/tooltip";
import { currentLocale, setLanguagePreference, t } from "@/i18n";
import { showTree } from "@/lib/p4-navigation";
import { FileItems } from "./p4-menu-items";
import FileWindow from "./p4-file-window";

const { connection, display } = vi.hoisted(() => ({
  connection: { client: "fixture", root: "/workspace" },
  display: { language: "en", diffSplit: true, diffIgnoreWhitespace: false, codeFontFamily: "", codeFontSize: 13 },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => ({ connection }) }));
vi.mock("@/state/workspace-context", () => ({
  useWorkspaceSelect: (select: (state: object) => unknown) => select({ prefs: { ...display, unrelated: "private" } }),
}));
vi.mock("@/lib/p4-navigation", () => ({ showTree: vi.fn() }));
vi.mock("@/components/ui/context-menu", () => ({
  ContextMenuItem: ({ children, onSelect }: { children: ReactNode; onSelect: () => void }) => <button onClick={onSelect}>{children}</button>,
}));

let root: Root;
let node: HTMLDivElement;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  node = document.createElement("div");
  root = createRoot(node);
  vi.resetAllMocks();
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
  setLanguagePreference("system");
});

const path = "//fixture/a.txt";
it("keeps inline navigation and pins the menu file, including the local opened path", async () => {
  vi.mocked(invoke).mockResolvedValue(undefined);
  function click(label: string) {
    const button = [...node.querySelectorAll("button")].find(item => item.textContent === label);
    expect(button).toBeDefined();
    button!.click();
  }
  await act(async () => root.render(<FileItems path={path} />));
  expect(node.textContent).not.toContain(t("p4.diffWindow"));
  click(t("p4.fileHistoryAction"));
  expect(showTree).toHaveBeenCalledWith("depot", path);
  expect(invoke).not.toHaveBeenCalled();
  click(t("p4.historyWindow"));
  expect(invoke).toHaveBeenCalledWith("p4_open_file_window", { connection, target: { kind: "history", path }, display });
  for (const source of [
    { kind: "revision", path, revision: "7" },
    { kind: "opened", path: "a.txt" },
    { kind: "shelf", path, changeId: "33" },
  ] as const) {
    await act(async () => root.render(<FileItems path={path} source={source} />));
    click(t("p4.diffWindow"));
    expect(invoke).toHaveBeenLastCalledWith("p4_open_file_window", { connection, target: source, display });
  }
  expect(showTree).toHaveBeenCalledOnce();
});

const view = <StrictMode><TooltipProvider><FileWindow /></TooltipProvider></StrictMode>;
it("reads only its own document once without a workspace or session", async () => {
  const revision = { rev: "7", depotPath: path, user: "sample", change: "88", time: 0, description: "Pinned revision" };
  vi.mocked(invoke).mockResolvedValue({ client: "fixture", display, target: { kind: "history", path },
    content: { kind: "history", page: { revisions: [revision], next: null } } });
  await act(async () => root.render(view));
  expect(vi.mocked(invoke).mock.calls).toEqual([["read_file_window"]]);
  expect(node.textContent).toContain("Pinned revision");
  expect(node.textContent).toContain(path);
  expect(node.querySelector("button")).toBeNull();
});

it("redacts failures and retries the same diff", async () => {
  vi.mocked(invoke).mockRejectedValueOnce(new Error("sensitive")).mockResolvedValueOnce({
    client: "fixture", display, target: { kind: "revision", path, revision: "7" },
    content: { kind: "diff", diff: { binary: true } },
  });
  await act(async () => root.render(view));
  expect(node.textContent).not.toContain("sensitive");
  await act(async () => node.querySelector("button")!.click());
  expect(node.textContent).toContain("#7");
  expect(node.textContent).toContain(t("p4.binaryFile"));
  expect(vi.mocked(invoke).mock.calls).toEqual([["read_file_window"], ["read_file_window"]]);
});

it("searches and switches layout without saving preferences or reloading the shelf", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  const diff = { path, binary: false, truncated: false, oldPath: null,
    lines: [{ kind: "add", content: "new text", newLineno: 1, oldLineno: null }] };
  vi.mocked(invoke).mockResolvedValue({
    client: "fixture", display, target: { kind: "shelf", path, changeId: "33" }, content: { kind: "diff", diff },
  });
  await act(async () => root.render(view));
  expect(node.textContent).toContain("new text");
  const button = (label: string) => node.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
  const split = button(t("git-files.sideBySide"));
  expect(split.getAttribute("aria-pressed")).toBe("true");
  await act(async () => split.click());
  expect(split.getAttribute("aria-pressed")).toBe("false");
  await act(async () => button(t("git-files.search.find")).click());
  expect(node.querySelector('[role="search"] input')).not.toBeNull();
  expect(vi.mocked(invoke).mock.calls).toEqual([["read_file_window"]]);
});

it("ignores a late response after closing", async () => {
  let resolve!: (value: unknown) => void;
  vi.mocked(invoke).mockReturnValue(new Promise(done => { resolve = done; }));
  await act(async () => root.render(view));
  await act(async () => root.render(null));
  await act(async () => resolve({ display: { language: "zh-CN" } }));
  expect(currentLocale()).toBe("en");
});
