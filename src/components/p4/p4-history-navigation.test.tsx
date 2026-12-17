// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguagePreference } from "@/i18n";
import { p4Api } from "@/lib/p4";
import { P4Files } from "./p4-files";
import { P4Pending } from "./p4-pending";
import { P4TreeCacheProvider } from "./p4-tree-cache";

const connection = { root: "/work", client: "main" };
const a = "//depot/a.txt", b = "//depot/src/b.txt";
const file = (depotPath: string, shelved = false) => ({
  depotPath, localPath: "", rev: "2", action: "edit", binary: false, status: "", detail: "", shelved,
});
const change = { id: "52", description: "Review", files: [file(a), { ...file(b), action: "" }], shelved: true };
const page = (path: string) => ({
  revisions: [{ depotPath: path, change: "21", rev: "2", user: "alice", description: "Edited " + path, action: "edit", time: 0 }],
  next: null,
});
const entry = (path: string, dir = false) => ({ path, name: path.split("/").at(-1), dir, ignored: false, status: "", detail: "" });
const state = {
  connection, filesEpoch: 0, busy: false, pending: [change], selectedChange: change.id, selectedFile: a, selectedShelved: false,
  pendingShelves: { "52": { status: "ready", detail: { ...change, files: [file(b, true)] } } },
  listDir: vi.fn(), listDepot: vi.fn(), filelog: vi.fn(), revisionDiff: vi.fn(), describeSubmitted: vi.fn(),
  setView: show, selectFile(path: string, shelved: boolean) {
    state.selectedFile = path;
    state.selectedShelved = shelved;
    show("pending");
  },
};
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => state }));
vi.mock("@/state/workspace-context", () => ({ useWorkspaceSelect: () => ({}), useWorkspacePick: () => ({ p4PendingExpanded: { "/work": ["change:52", "shelf:52"] } }) }));
vi.mock("@/state/use-panel-group-layout", () => ({ usePanelGroupLayout: () => ({}) }));
vi.mock("./p4-diff", () => ({ P4Diff: () => null }));
vi.mock("./p4-file-view", () => ({ P4FileView: () => null }));
vi.mock("@/components/ui/resizable", () => {
  const panel = ({ children }: { children: ReactNode }) => children;
  return { ResizablePanel: panel, ResizablePanelGroup: panel, ResizableHandle: () => null };
});

let root: Root, host: HTMLDivElement;
function show(view: string) {
  root.render(<TooltipProvider><P4TreeCacheProvider><P4Files>
    {view === "pending" ? <P4Pending showHistory={false} onToggleHistory={vi.fn()} /> : null}
  </P4Files></P4TreeCacheProvider></TooltipProvider>);
}
function row(name: string, shelf = false) {
  return [...host.querySelectorAll<HTMLButtonElement>(`[data-drop="${shelf ? "shelf" : "open"}"] button`)]
    .find(node => node.textContent === name)!;
}
async function history(node: HTMLElement) {
  await act(async () => { node.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2, cancelable: true })); });
  const actions = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].filter(item => item.textContent === "File history");
  expect(actions).toHaveLength(1);
  await act(async () => actions[0].click());
}
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.resetAllMocks();
  state.busy = false;
  state.selectedFile = a;
  state.selectedShelved = false;
  state.listDir.mockResolvedValue([entry("/work/a.txt")]);
  state.listDepot.mockImplementation(async path => path === "" ? [entry("//depot", true)]
    : path === "//depot" ? [entry(a), entry("//depot/src", true)] : [entry("//depot/src/B.txt"), entry(b)]);
  vi.spyOn(p4Api, "listingStatus").mockResolvedValue([]);
  state.filelog.mockImplementation(async path => page(path));
  state.describeSubmitted.mockResolvedValue({ ...change, id: "21", user: "alice", files: [] });
  state.revisionDiff.mockResolvedValue(null);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => show("pending"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps File history on a busy multi-selection and targets only the clicked row", async () => {
  await act(async () => row("b.txt").click());
  state.busy = true;
  await act(async () => { row("a.txt").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
  await history(row("b.txt"));
  expect(state.filelog).toHaveBeenCalledExactlyOnceWith(b, null);
  await act(async () => show("pending"));
  expect(row("b.txt").classList.contains("bg-muted")).toBe(true);
});

it("does not let a delayed depot expansion replace a workspace file chosen afterwards", async () => {
  let finish!: (rows: ReturnType<typeof entry>[]) => void;
  state.listDepot.mockImplementation(async path => path === "" ? [entry("//depot", true)]
    : new Promise(resolve => { finish = resolve; }));
  await history(row("b.txt"));
  const workspaceFile = "/work/a.txt";
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Workspace")!.click());
  await history(host.querySelector<HTMLElement>(`[data-tree-path="${workspaceFile}"]`)!);
  await act(async () => finish([entry("//depot/src", true)]));
  expect(state.listDepot).not.toHaveBeenCalledWith("//depot/src");
  expect(state.filelog).toHaveBeenLastCalledWith(workspaceFile, null);
  expect(host.textContent).toContain("Edited " + workspaceFile);
});

it.each([false, true])("opens B from Pending (shelved: %s) after A and returns to B in context", async shelved => {
  let finish!: (result: ReturnType<typeof page>) => void;
  state.filelog.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await history(row("a.txt"));
  expect(state.filelog).toHaveBeenCalledWith(a, null);
  await act(async () => show("pending"));
  const filter = () => host.querySelector<HTMLInputElement>('input[type="search"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(filter(), "b.txt");
    filter().dispatchEvent(new Event("input", { bubbles: true }));
  });
  await history(row("b.txt", shelved));
  await act(async () => finish(page(a)));
  expect(state.filelog).toHaveBeenLastCalledWith(b, null);
  expect(state.revisionDiff).toHaveBeenCalledExactlyOnceWith(b, "2");
  expect(host.textContent).toContain("Edited " + b);
  const selected = [...host.querySelectorAll<HTMLElement>("[data-tree-path]")].filter(node => node.classList.contains("bg-muted"));
  expect(selected.map(node => node.dataset.treePath)).toEqual([b]);
  await act(async () => show("pending"));
  expect(filter().value).toBe("b.txt");
  expect(row("b.txt", shelved).classList.contains("bg-muted")).toBe(true);
});
