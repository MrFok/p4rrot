// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { P4Pending } from "./p4-pending";
import { P4Header } from "./p4-header";
import { SyncSelectionProvider } from "@/state/p4-sync-selection";
import { P4TreeCacheProvider } from "./p4-tree-cache";
import { gitApi } from "@/lib/git";
import { p4Api } from "@/lib/p4";
import * as tools from "@/lib/diff-tools";
import { onRevealFile } from "@/lib/p4-navigation";

const path = "//depot/example.txt";
const file = { depotPath: path, action: "edit", status: "", detail: "", shelved: false };
const change = { id: "52", user: "sam", description: "Fix layout\nMore detail", files: [file], shelved: true };
const defaultChange = { id: "default", user: "", description: "", files: [file], shelved: false };
const state = {
  sync: vi.fn(),
  connection: { root: "/work", client: "sample", user: "lee" },
  pending: [defaultChange, change], selectedChange: change.id, selectedFile: path, selectedShelved: false,
  description: change.description,
  pendingShelves: { "52": { status: "ready", detail: { ...change, files: [{ ...file, shelved: true }] } } },
  selectFile: vi.fn((_: string, shelved: boolean) => { state.selectedShelved = shelved; }),
};

vi.mock("@/state/p4-context", () => ({ useP4Pick: () => state, useP4: () => state }));
vi.mock("@/state/use-panel-group-layout", () => ({ usePanelGroupLayout: () => ({}) }));
vi.mock("@/state/use-p4-pending-expansion", () => ({
  useP4PendingExpansion: () => ({ openChanges: new Set(["52"]), shelvedOpen: new Set(["52"]) }),
}));
vi.mock("./p4-diff", () => ({ P4Diff: () => null }));
vi.mock("./p4-change-dialog", () => ({
  P4ChangeDialog: ({ request }: { request: { id: string; mode: string } }) => <output>{request.mode}:{request.id}</output>,
}));
vi.mock("./p4-diff-stack", () => ({
  P4DiffStack: ({ files }: { files: unknown[] }) => <output>{JSON.stringify(files)}</output>,
}));
vi.mock("@/components/ui/resizable", () => ({
  ResizablePanel: ({ children }: { children: ReactNode }) => children,
  ResizablePanelGroup: ({ children, onFocusCapture }: React.HTMLAttributes<HTMLDivElement>) =>
    <div onFocusCapture={onFocusCapture}>{children}</div>,
  ResizableHandle: () => null,
}));

let host: HTMLDivElement, root: Root;
function row(shelf: boolean) {
  return host.querySelector<HTMLButtonElement>(`[data-drop="${shelf ? "shelf" : "open"}"] button[aria-pressed]`)!;
}
beforeEach(async () => {
  localStorage.clear();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  state.selectedShelved = false;
  state.selectFile.mockClear();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<TooltipProvider><P4TreeCacheProvider>
    <P4Pending showHistory={false} onToggleHistory={vi.fn()} />
  </P4TreeCacheProvider></TooltipProvider>));
});
afterEach(async () => {
  vi.restoreAllMocks();
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it("syncs only explicitly picked open files, never an initial preview or a shelf", async () => {
  await act(async () => root.render(<TooltipProvider><SyncSelectionProvider><P4Header />
    <P4TreeCacheProvider><P4Pending showHistory={false} onToggleHistory={vi.fn()} /></P4TreeCacheProvider>
  </SyncSelectionProvider></TooltipProvider>));
  const sync = host.querySelector<HTMLButtonElement>('button[aria-label="Get latest"]')!;
  expect(sync.disabled).toBe(true);
  await act(async () => row(false).click());
  await act(async () => sync.click());
  expect(state.sync).toHaveBeenCalledExactlyOnceWith([path]);
  await act(async () => row(true).click());
  expect(sync.disabled).toBe(true);
});

it("restores the hidden diff after a fresh mount only for its original workspace", async () => {
  const toggle = () => host.querySelector<HTMLButtonElement>('[aria-controls="p4-diff"]')!;
  const original = state.connection;
  await act(async () => toggle().click());
  for (const connection of [{ ...original, client: "other" }, original]) {
    await act(async () => root.render(null));
    state.connection = connection;
    await act(async () => root.render(<TooltipProvider><P4TreeCacheProvider>
      <P4Pending showHistory={false} onToggleHistory={vi.fn()} />
    </P4TreeCacheProvider></TooltipProvider>));
    expect(toggle().getAttribute("aria-expanded")).toBe(String(connection !== original));
  }
});

it("shows change, owner and summary in workspace order and opens New from the icon", async () => {
  expect(host.textContent).not.toMatch(/Review changelist|Group by CR/);
  expect(host.textContent).toContain("ChangeUserDescription");
  const rows = host.querySelectorAll('[role="listitem"] button[aria-keyshortcuts="F2"]');
  expect(Array.from(rows, row => Array.from(row.children, cell => cell.textContent))).toEqual([
    ["default", "lee", "1 opened file"],
    ["#52", "sam", "Fix layout"],
  ]);
  const create = host.querySelector<HTMLButtonElement>('button[aria-label="New changelist"]')!;
  expect(create.textContent).toBe("");
  await act(async () => create.click());
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("New changelist");
});

it.each(["context menu", "F2", "double click"])("opens the targeted editor via %s", async method => {
  const target = host.querySelector('[data-change="default"] button[aria-keyshortcuts="F2"]')!;
  if (method === "context menu") {
    await act(async () => { target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })); });
    const items = Array.from(document.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    expect(items.some(item => item.textContent === "Edit changelist")).toBe(true);
    await act(async () => items.find(item => item.textContent === "Review changelist")!.click());
  } else {
    const event = method === "F2" ? new KeyboardEvent("keydown", { key: "F2", bubbles: true })
      : new MouseEvent("dblclick", { bubbles: true });
    await act(async () => { target.dispatchEvent(event); });
  }
  expect(host.querySelector("output")?.textContent).toBe("edit:default");
});

it.each([false, true])("opens the selected version in the default app without expanding the diff (shelf: %s)", async shelf => {
  const local = vi.spyOn(gitApi, "openInEditor").mockResolvedValue(undefined);
  const locate = vi.spyOn(p4Api, "locate").mockResolvedValue({ local: "/work/example.txt", depot: path });
  const snapshot = vi.spyOn(tools, "openDiffEditor").mockResolvedValue(undefined);
  const toggle = host.querySelector<HTMLButtonElement>('[aria-controls="p4-diff"]')!;
  await act(async () => toggle.click());
  await act(async () => row(shelf).click());
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await act(async () => { row(shelf).dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  if (shelf) {
    expect(snapshot).toHaveBeenCalledWith({ kind: "perforce", connection: state.connection, source: { kind: "shelf", path, changeId: "52" } }, null);
    expect(local).not.toHaveBeenCalled();
  } else {
    expect(locate).toHaveBeenCalledWith(state.connection, path);
    expect(local).toHaveBeenCalledWith("/work/example.txt");
  }
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await act(async () => row(shelf).focus());
  await act(async () => { row(shelf).dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true })); });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(state.selectFile).toHaveBeenLastCalledWith(path, shelf, "52");
});

it("reviews both versions in tree order and exits the stack on file navigation", async () => {
  const reveal = vi.fn();
  const unsubscribe = onRevealFile(reveal);
  await act(async () => row(true).click());
  await act(async () => { row(false).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
  unsubscribe();
  expect(reveal).toHaveBeenCalledWith(path);
  await act(async () => row(false).focus());
  await act(async () => { row(false).dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true })); });
  expect(host.querySelectorAll("output")).toHaveLength(1);
  expect(JSON.parse(host.querySelector("output")!.textContent!)).toEqual([
    { source: { kind: "opened", path }, label: path },
    { source: { kind: "shelf", path, changeId: "52" }, label: expect.stringContaining("52") },
  ]);
  await act(async () => row(true).click());
  expect(host.querySelector("output")).toBeNull();
  expect(state.selectedShelved).toBe(true);
});
