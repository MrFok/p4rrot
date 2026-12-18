// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { P4Pending } from "./p4-pending";
import { P4TreeCacheProvider } from "./p4-tree-cache";

const path = "//depot/example.txt";
const file = { depotPath: path, action: "edit", status: "", detail: "", shelved: false };
const change = { id: "52", description: "Review", files: [file], shelved: true };
const state = {
  connection: { root: "/work", client: "sample" },
  pending: [change], selectedChange: change.id, selectedFile: path, selectedShelved: false,
  pendingShelves: { "52": { status: "ready", detail: { ...change, files: [{ ...file, shelved: true }] } } },
  selectFile: vi.fn((_: string, shelved: boolean) => { state.selectedShelved = shelved; }),
};

vi.mock("@/state/p4-context", () => ({ useP4Pick: () => state }));
vi.mock("@/state/use-panel-group-layout", () => ({ usePanelGroupLayout: () => ({}) }));
vi.mock("@/state/use-p4-pending-expansion", () => ({
  useP4PendingExpansion: () => ({ openChanges: new Set(["52"]), shelvedOpen: new Set(["52"]) }),
}));
vi.mock("./p4-diff", () => ({ P4Diff: () => null }));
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
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it.each([false, true])("reopens the collapsed diff on double click (shelf: %s)", async shelf => {
  const toggle = host.querySelector<HTMLButtonElement>('[aria-controls="p4-diff"]')!;
  await act(async () => toggle.click());
  await act(async () => row(shelf).click());
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await act(async () => { row(shelf).dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(state.selectFile).toHaveBeenLastCalledWith(path, shelf, "52");
});

it("reviews both versions in tree order and exits the stack on file navigation", async () => {
  await act(async () => row(true).click());
  await act(async () => { row(false).dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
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
