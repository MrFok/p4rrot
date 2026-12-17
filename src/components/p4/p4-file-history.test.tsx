// @vitest-environment jsdom
import { act, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { DEFAULT_PANEL_LAYOUTS } from "@/lib/prefs";
import type { PanelLayout, PanelLayoutId } from "@/types/git";
import { P4FileHistory } from "./p4-file-history";
import { P4TreeCacheProvider } from "./p4-tree-cache";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguagePreference } from "@/i18n";
import type { FileDiff } from "@/types/diff";
import type { P4Changelist, P4HistoryCursor, P4Revision } from "@/types/p4";

const calls = vi.hoisted(() => ({ filelog: vi.fn(), compareFiles: vi.fn(), revisionDiff: vi.fn(), describeSubmitted: vi.fn(), selectSubmitted: vi.fn(), setView: vi.fn() }));
const prefs = { panelLayouts: { ...DEFAULT_PANEL_LAYOUTS }, diffIgnoreWhitespace: false };
const updatePanelLayout = vi.fn((id: PanelLayoutId, layout: PanelLayout) => {
  prefs.panelLayouts[id] = layout;
});
vi.mock("@/state/workspace-context", () => ({
  useWorkspaceSelect: (select: (state: { prefs: typeof prefs }) => unknown) => select({ prefs }),
  useWorkspacePick: () => ({ updatePanelLayout }),
}));
let connection = { client: "work" };
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => ({ ...calls, connection }) }));
vi.mock("@/components/p4/p4-diff", () => ({ P4Diff: ({ diff, fileSource, empty, loading }: { diff: FileDiff | null; fileSource?: { path: string; revision: string }; empty: string; loading: boolean }) => <div data-diff-source={JSON.stringify(fileSource)}>{loading ? null : diff?.path ?? empty}</div> }));
vi.mock("@/components/p4/p4-get-revision-dialog", () => ({ P4GetRevisionDialog: () => null }));
const resized = { "p4-file-history": 39, "p4-file-detail": 61 };
vi.mock("@/components/ui/resizable", () => ({
  ResizablePanelGroup: ({ children, defaultLayout, onLayoutChanged }: {
    children: ReactNode;
    defaultLayout?: PanelLayout;
    onLayoutChanged: (layout: PanelLayout, meta: { isUserInteraction: boolean }) => void;
  }) => <div data-layout={JSON.stringify(defaultLayout)} onDoubleClick={() => onLayoutChanged(resized, { isUserInteraction: true })}>{children}</div>,
  ResizablePanel: ({ children, id }: { children: ReactNode; id: string }) => <div id={id}>{children}</div>,
  ResizableHandle: () => null,
}));

const revision = (rev: string, change = rev, depotPath = "//depot/app.ts"): P4Revision => ({ rev, change, depotPath, action: "edit", user: "alice", time: 1, description: `Change ${change}` });
const details = (id: string): P4Changelist => ({ id, user: "alice", client: "work", status: "submitted", description: `Change ${id}`, time: 1, shelved: false, files: ["app.ts", "theme.ts"].map(name => ({ depotPath: `//depot/${name}`, localPath: "", rev: id, action: "edit", binary: false, status: "edit", detail: "", shelved: false })) });
const diff = (path: string): FileDiff => ({ path, oldPath: null, binary: false, truncated: false, lines: [] });
let root: Root, container: HTMLDivElement;
async function render() { await act(async () => root.render(<StrictMode><TooltipProvider><P4FileHistory path="//depot/app.ts" /></TooltipProvider></StrictMode>)); }
async function clickRevision(index: number, shiftKey = false) { await act(async () => document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')[index].dispatchEvent(new MouseEvent("click", { bubbles: true, shiftKey }))); }
function fileButton(name: string) {
  const row = document.querySelector<HTMLButtonElement>(`button:has([title="//depot/${name}"])`);
  expect(row?.textContent).toContain(name);
  expect(row?.querySelector('[title^="//depot/"] [role="img"]')?.textContent).toMatch(/^#\d+$/);
  return row!;
}
function button(label: string) { const result = [...document.querySelectorAll("button")].find(node => node.textContent?.trim() === label); expect(result, label).toBeDefined(); return result!; }
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); setLanguagePreference("en"); vi.resetAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  prefs.panelLayouts.p4FileHistory = DEFAULT_PANEL_LAYOUTS.p4FileHistory;
  prefs.diffIgnoreWhitespace = false;
  calls.filelog.mockResolvedValue({ revisions: [revision("3"), revision("2")], next: null });
  calls.describeSubmitted.mockImplementation(async id => details(id)); calls.revisionDiff.mockImplementation(async path => diff(path));
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => { await act(async () => root.unmount()); container.remove(); vi.unstubAllGlobals(); });

it("clears the old preview while reloading the same revision with new whitespace settings", async () => {
  await render();
  const preview = () => container.querySelector("[data-diff-source]")?.textContent;
  expect(preview()).toBe("//depot/app.ts");
  calls.revisionDiff.mockReturnValue(new Promise(() => {}));
  prefs.diffIgnoreWhitespace = true;
  await render();
  expect(preview()).toBe("");
  expect(calls.revisionDiff).toHaveBeenCalledTimes(2);
});

it("describes the unselected revision and changelist on focus and hover without loading its details", async () => {
  const description = "Update layout\n\n  Preserve spacing and fix overflow";
  calls.filelog.mockResolvedValue({ revisions: [revision("3"), { ...revision("2", "101"), description }], next: null });
  await render();
  const row = container.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!;
  const tooltip = () => document.querySelector('[role="tooltip"]');
  await act(async () => row.focus());
  expect(tooltip()?.textContent).toContain(description);
  expect(row.getAttribute("aria-describedby")).toBe(tooltip()?.id);
  await act(async () => row.blur());
  vi.useFakeTimers();
  try {
    for (const label of ["#2", "#101"]) {
      const target = [...row.querySelectorAll("span")].find(span => span.textContent === label)!;
      await act(async () => { target.dispatchEvent(new PointerEvent("pointermove", { pointerType: "mouse", bubbles: true })); });
      await act(async () => vi.advanceTimersByTimeAsync(650));
      expect(tooltip()?.textContent, label).toContain(description);
      await act(async () => { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
      await act(async () => { row.dispatchEvent(new PointerEvent("pointerout", { bubbles: true })); });
    }
  } finally { vi.useRealTimers(); }
  expect(calls.describeSubmitted).toHaveBeenCalledExactlyOnceWith("3");
});

it("distinguishes a failed history read, no submitted revisions and an empty revision diff", async () => {
  calls.filelog.mockRejectedValueOnce(new Error("Access denied")).mockResolvedValueOnce({ revisions: [], next: null });
  await render();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("Access denied");
  expect(container.textContent).not.toContain("No revision");
  await act(async () => button("Retry").click());
  expect(container.textContent).toContain("No submitted revisions");
  expect(calls.revisionDiff).not.toHaveBeenCalled();
  await act(async () => root.render(null));
  calls.revisionDiff.mockResolvedValue(null);
  await render();
  expect(container.textContent).toContain("No text differences");
});

it("discards an earlier filelog after the requested path changes", async () => {
  let finish!: (value: unknown) => void;
  calls.filelog.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const visit = (path: string) => act(async () => root.render(<TooltipProvider><P4FileHistory path={path} /></TooltipProvider>));
  await visit("//depot/old.ts");
  await visit("//depot/app.ts");
  await act(async () => finish({ revisions: [revision("9", "19", "//depot/old.ts")], next: null }));
  expect(calls.revisionDiff).toHaveBeenCalledExactlyOnceWith("//depot/app.ts", "3");
});

it("saves a File History resize and restores it on remount", async () => {
  await render();
  const group = () => container.querySelector<HTMLElement>("[data-layout]")!;
  expect([...group().children].map(panel => panel.id)).toEqual(Object.keys(DEFAULT_PANEL_LAYOUTS.p4FileHistory));
  await act(async () => group().dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
  expect(updatePanelLayout).toHaveBeenCalledWith("p4FileHistory", resized);
  await act(async () => root.render(null));
  await render();
  expect(JSON.parse(group().dataset.layout!)).toEqual(resized);
});

it("restores the older revision only for the same file and connection", async () => {
  const visit = (path?: string) => act(async () => root.render(
    <TooltipProvider><P4TreeCacheProvider>{path && <P4FileHistory key={path} path={path} />}</P4TreeCacheProvider></TooltipProvider>
  ));
  const path = "//depot/app.ts";
  await visit(path);
  await clickRevision(1);
  await visit();
  await visit("//depot/other.ts");
  expect(calls.describeSubmitted).toHaveBeenLastCalledWith("3");
  await visit(path);
  expect(calls.revisionDiff).toHaveBeenLastCalledWith(path, "2");
  await visit();
  connection = { ...connection };
  await visit(path);
  expect(calls.describeSubmitted).toHaveBeenLastCalledWith("3");
});

it("shows the clicked revision immediately and lets its changelist files drive the diff", async () => {
  await render(); expect(calls.revisionDiff).toHaveBeenLastCalledWith("//depot/app.ts", "3");
  expect(document.querySelector('input')).toBeNull(); expect(button("Compare revisions")).toBeDefined();
  await act(async () => fileButton("theme.ts").click()); expect(calls.revisionDiff).toHaveBeenLastCalledWith("//depot/theme.ts", "3");
  await clickRevision(1, true); expect(calls.describeSubmitted).toHaveBeenLastCalledWith("2"); expect(calls.revisionDiff).toHaveBeenLastCalledWith("//depot/app.ts", "2");
});

it("discards late changelist details and diffs after another revision is selected", async () => {
  let oldDetail!: (value: P4Changelist) => void, oldDiff!: (value: FileDiff) => void;
  calls.describeSubmitted.mockImplementation(id => id === "3" ? new Promise(resolve => { oldDetail = resolve; }) : Promise.resolve(details(id)));
  calls.revisionDiff.mockImplementation((path, rev) => rev === "3" ? new Promise(resolve => { oldDiff = resolve; }) : Promise.resolve(diff(path + "#" + rev)));
  await render(); await clickRevision(1);
  await act(async () => { oldDetail(details("3")); oldDiff(diff("stale")); });
  expect(document.body.textContent).not.toContain("stale");
  expect(document.querySelector('[data-diff-source]')?.getAttribute('data-diff-source')).toContain('"revision":"2"');
  await act(async () => fileButton("theme.ts").click()); expect(calls.revisionDiff).toHaveBeenLastCalledWith("//depot/theme.ts", "2");
});

it("pages across renames and shows the selected historical depot path", async () => {
  const cursor: P4HistoryCursor = { depotPath: "//depot/old.ts", beforeRevision: 8 };
  calls.filelog.mockResolvedValueOnce({ revisions: [revision("3")], next: cursor }).mockResolvedValueOnce({ revisions: [revision("7", "1", "//depot/old.ts")], next: null });
  await render(); await act(async () => button("Load older revisions").click());
  expect(calls.filelog).toHaveBeenLastCalledWith("//depot/app.ts", cursor);
  await clickRevision(1); expect(calls.revisionDiff).toHaveBeenLastCalledWith("//depot/old.ts", "7");
  expect(fileButton("old.ts")).toBeDefined();
});

it("keeps the selected revision usable when its changelist detail fails", async () => {
  calls.describeSubmitted.mockRejectedValueOnce(new Error("Detail unavailable"));
  await render(); expect(document.body.textContent).toContain("Detail unavailable");
  expect(calls.revisionDiff).toHaveBeenCalledWith("//depot/app.ts", "3");
  await act(async () => button("Retry").click());
  expect(document.body.textContent).not.toContain("Detail unavailable"); expect(fileButton("theme.ts")).toBeDefined();
});

it("keeps history focused on revision details and diff without nested view controls", async () => {
  await render(); await act(async () => fileButton("theme.ts").click());
  expect(calls.revisionDiff).toHaveBeenLastCalledWith("//depot/theme.ts", "3");
  expect(document.querySelector('[role="group"][aria-label="File view"]')).toBeNull();
  expect(document.body.textContent).not.toContain("Line history");
});

it("opens the right-clicked revision changelist even when another revision is selected", async () => {
  await render();
  const other = container.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")[1];
  await act(async () => other.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(node => node.textContent === "View changelist");
  expect(item).toBeDefined();
  await act(async () => item!.click());
  expect(calls.setView).toHaveBeenCalledWith("submitted");
  expect(calls.selectSubmitted).toHaveBeenCalledExactlyOnceWith("2");
});

it("compares non-adjacent revisions in chronological order and swaps the exact external pair", async () => {
  const path = "//depot/app.ts";
  calls.filelog.mockResolvedValue({ revisions: [revision("9", "140"), revision("8", "103"), revision("2", "75")], next: null });
  calls.compareFiles.mockResolvedValue(diff(path));
  await render();
  const other = container.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")[2];
  await act(async () => other.dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })));
  const base = { kind: "revision", depotPath: path, revision: "2" };
  const head = { ...base, revision: "9" };
  expect(calls.compareFiles).toHaveBeenLastCalledWith({ path, base, head });
  const dialog = document.querySelector('[role="dialog"]')!;
  expect(dialog.textContent).toContain("CL 75");
  expect(dialog.textContent).toContain("CL 140");
  await act(async () => dialog.querySelector<HTMLButtonElement>('[aria-label="Swap sides"]')!.click());
  expect(calls.compareFiles).toHaveBeenLastCalledWith({ path, base: head, head: base });
  expect(JSON.parse(dialog.querySelector("[data-diff-source]")!.getAttribute("data-diff-source")!))
    .toEqual({ kind: "compare", request: { path, base: head, head: base } });
});
