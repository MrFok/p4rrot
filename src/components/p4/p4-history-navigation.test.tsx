// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguagePreference } from "@/i18n";
import { p4Api } from "@/lib/p4";
import { gitApi } from "@/lib/git";
import { SyncSelectionProvider, useSyncSelection } from "@/state/p4-sync-selection";
import type { P4Connection } from "@/types/p4";
import { P4Files } from "./p4-files";
import { P4Pending } from "./p4-pending";
import { P4Offline } from "./p4-offline";
import { enterOffline } from "@/lib/p4-workspace-scan";
import { P4TreeCacheProvider } from "./p4-tree-cache";

const connection = { root: "/work", client: "main", port: "example", user: "sam", stream: "//streams/main" };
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
  description: change.description, shelveSelected: vi.fn(), saveChange: vi.fn(), selectChange: vi.fn(),
  connection, filesEpoch: 0, busy: false, pending: [change], selectedChange: change.id, selectedFile: a, selectedShelved: false,
  pendingShelves: { "52": { status: "ready", detail: { ...change, shelfFingerprint: "original", files: [file(b, true)] } } },
  listDir: vi.fn(), listDepot: vi.fn(), filelog: vi.fn(), revisionDiff: vi.fn(), describeSubmitted: vi.fn(),
  setView: show, selectFile(path: string, shelved: boolean) {
    state.selectedFile = path;
    state.selectedShelved = shelved;
    show("pending");
  },
};
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => state }));
vi.mock("@/state/workspace-context", () => ({ useWorkspaceSelect: () => ({}), useWorkspacePick: () => ({
  activeTab: { kind: "repo", path: "/work" }, p4PendingExpanded: { "/work": ["change:52", "shelf:52"] },
}) }));
vi.mock("@/state/use-panel-group-layout", () => ({ usePanelGroupLayout: () => ({}) }));
vi.mock("./p4-diff", () => ({ P4Diff: () => null }));
vi.mock("./p4-file-view", () => ({ P4FileView: () => null }));
vi.mock("@/components/ui/resizable", () => {
  const panel = ({ children }: { children: ReactNode }) => children;
  return { ResizablePanel: panel, ResizablePanelGroup: panel, ResizableHandle: () => null };
});

let root: Root, host: HTMLDivElement;
function SyncTarget() {
  const paths = useSyncSelection(connection as P4Connection);
  return <output data-sync={paths?.join(",") ?? ""} />;
}
function show(view: string) {
  root.render(<TooltipProvider><SyncSelectionProvider><SyncTarget /><P4TreeCacheProvider><P4Files>
    {view === "pending" ? <P4Pending showHistory={false} onToggleHistory={vi.fn()} /> : null}
  </P4Files></P4TreeCacheProvider></SyncSelectionProvider></TooltipProvider>);
}
function row(name: string, shelf = false) {
  return [...host.querySelectorAll<HTMLButtonElement>(`[data-drop="${shelf ? "shelf" : "open"}"] button`)]
    .find(node => node.querySelector(".truncate")?.textContent === name)!;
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
  vi.spyOn(p4Api, "locate").mockResolvedValue({ local: "/work/a.txt", depot: a });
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
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps Pending mounted while selection moves between the tree, search, opened files and shelves", async () => {
  const editor = vi.spyOn(gitApi, "openInEditor").mockResolvedValue(undefined);
  const tree = (path: string) => [...host.querySelectorAll<HTMLButtonElement>(`[data-tree-path="${path}"]`)].at(-1)!;
  const pending = row("a.txt");
  const check = (target: string) => {
    expect(row("a.txt")).toBe(pending);
    expect(host.querySelector("[data-sync]")?.getAttribute("data-sync")).toBe(target);
  };
  await act(async () => row("b.txt").click());
  check(b);
  await act(async () => tree("/work/a.txt").click());
  check("/work/a.txt");
  await act(async () => { tree("/work/a.txt").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  expect(editor).toHaveBeenCalledWith("/work/a.txt");
  check("/work/a.txt");
  await act(async () => tree("/work").click());
  check("/work/...");
  await act(async () => row("b.txt", true).click());
  check("");
  expect(tree("/work").getAttribute("aria-current")).not.toBe("true");
  await act(async () => row("a.txt").click());
  await act(async () => { tree("/work/a.txt").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
  check("/work/a.txt");
  await act(async () => { row("a.txt").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
  check(a);
  expect(tree("/work/a.txt").getAttribute("aria-pressed")).toBe("true");
  await act(async () => [...host.querySelectorAll("button")].find(button => button.textContent === "Depot")!.click());
  vi.spyOn(p4Api, "searchDepot").mockResolvedValue({ hits: [{ ...entry(b), name: "b.txt" }], truncated: false, scope: "" });
  vi.useFakeTimers();
  try {
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Search files"]')!.click());
    const input = host.querySelector<HTMLInputElement>('input[aria-label="Search files"]')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "b.txt");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => vi.advanceTimersByTimeAsync(500));
    await act(async () => tree("//depot/src").click());
    check("//depot/src/...");
    await act(async () => tree(b).click());
    check(b);
  } finally {
    vi.useRealTimers();
  }
  await history(tree(b));
  expect(state.filelog).toHaveBeenCalledWith(b, null);
  expect(host.contains(pending)).toBe(false);
});

it("shares workspace and Pending expansion across offline changes, a cold restart and reconnect", async () => {
  const toggle = (selector: string) => act(async () => host.querySelector<HTMLButtonElement>(selector)!.click());
  const folder = '[aria-label="Expand src"]';
  const changeToggle = '[role="listitem"] button[aria-expanded]';
  const shelfToggle = '[role="listitem"] button.pl-7[aria-expanded]';
  const offline = () => act(async () => root.render(<TooltipProvider><P4Offline /></TooltipProvider>));
  const unmount = () => act(async () => root.render(null));
  const listing = vi.spyOn(p4Api, "offlineList").mockImplementation(async (_, dir) =>
    dir ? [{ ...entry("src/b.txt"), name: "b.txt" }] : [{ ...entry("src", true), name: "src" }]);
  state.listDir.mockImplementation(async path => path ? [entry("/work/src/b.txt")] : [entry("/work/src", true)]);
  state.filesEpoch++;
  await act(async () => show("pending"));
  await toggle(folder);
  await toggle(changeToggle);
  await unmount();
  vi.mocked(p4Api.locate).mockClear();
  enterOffline(connection.root, connection);
  Object.assign(state, { view: "pending", offlineContext: {
    treeKey: connection, selectedChange: change.id, users: new Map(), shelves: state.pendingShelves,
    pending: new Map([[change.id, change]]),
  } });
  try {
    await offline();
    expect(listing).toHaveBeenCalledWith("/work", "src");
    expect(host.querySelector(changeToggle)?.getAttribute("aria-expanded")).toBe("false");
    await toggle(changeToggle);
    expect(host.querySelector(shelfToggle)?.getAttribute("aria-expanded")).toBe("true");
    await toggle(shelfToggle);
    await unmount();
    Object.assign(state, { offlineContext: null, cachedChanges: { pending: [change], submitted: [] } });
    await offline();
    expect(host.querySelector('[data-tree-path="src/b.txt"]')).not.toBeNull();
    await toggle('[data-tree-path="src"]');
    await toggle(changeToggle);
    expect(p4Api.locate).not.toHaveBeenCalled();
    await unmount();
    await act(async () => show("pending"));
    expect(host.querySelector(folder)).not.toBeNull();
    expect(host.querySelector(changeToggle)?.getAttribute("aria-expanded")).toBe("false");
    await toggle(changeToggle);
    expect(host.querySelector(shelfToggle)?.getAttribute("aria-expanded")).toBe("false");
  } finally {
    Object.assign(state, { view: undefined, cachedChanges: undefined, offlineContext: undefined });
  }
});

it("reviews opened and existing shelf files before overwriting the displayed changelist", async () => {
  const header = host.querySelector('[data-change="52"] [aria-current="true"]')!;
  await act(async () => { header.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })); });
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === "Shelve")!.click());
  const review = document.querySelector('[role="dialog"]')!;
  expect(review.querySelector('[aria-label="Files to shelve"]')?.textContent).toContain("a.txt");
  expect(review.querySelector('[aria-label="Shelved files"]')?.textContent).toContain("b.txt");
  expect(state.shelveSelected).not.toHaveBeenCalled();
  await act(async () => [...review.querySelectorAll("button")].find(button => button.textContent === "Shelve")!.click());
  expect(state.shelveSelected).toHaveBeenCalledExactlyOnceWith({ ...change, shelfFingerprint: "original" });
});

it("requires a fresh confirmation if the shelf is replaced while the dialog is open", async () => {
  const header = host.querySelector('[data-change="52"] [aria-current="true"]')!;
  await act(async () => { header.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })); });
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === "Shelve")!.click());
  const original = state.pendingShelves;
  try {
    state.pendingShelves = { "52": { status: "ready", detail: { ...original["52"].detail, shelfFingerprint: "replacement" } } };
    await act(async () => show("pending"));
    const dialog = document.querySelector('[role="dialog"]')!;
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain("Shelf changed");
    expect([...dialog.querySelectorAll("button")].find(button => button.textContent === "Shelve")!.disabled).toBe(true);
    expect(state.shelveSelected).not.toHaveBeenCalled();
  } finally {
    state.pendingShelves = original;
  }
});

it("keeps the inline draft through Diff and File history and saves to the original change", async () => {
  vi.spyOn(p4Api, "changeJobs").mockResolvedValue({
    description: change.description, fingerprint: "snapshot", links: [{ id: "issue-11", status: "same" }], statuses: ["same"], defaultStatus: "same",
  });
  state.saveChange.mockResolvedValue(true);
  const click = (label: string) => act(async () => [...host.querySelectorAll("button")].find(b => b.textContent === label)!.click());
  const header = host.querySelector<HTMLButtonElement>('[data-change="52"] [aria-current="true"]')!;
  await act(async () => header.click());
  expect(host.querySelector("textarea")).toBeNull();
  await act(async () => { header.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
  expect(document.activeElement).toBe(host.querySelector("textarea"));
  expect(host.querySelector('[aria-label="Files to submit"]')?.textContent).toContain("a.txt");
  expect(host.querySelector('[aria-label="Shelved files"]')?.textContent).toContain("b.txt");
  expect(document.querySelector('[role="dialog"]')).toBeNull();
  const field = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "draft");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Unlink");
  await click("Diff");
  await history(row("b.txt"));
  await act(async () => show("pending"));
  expect(host.querySelector("textarea")?.value).toBe("draft");
  await click("Save");
  expect(state.saveChange).toHaveBeenCalledExactlyOnceWith("52", "draft", { fingerprint: "snapshot", links: [] });
  expect(host.querySelector("textarea")).toBeNull();
});

it("keeps File history on a busy multi-selection and targets only the clicked row", async () => {
  await act(async () => row("b.txt").click());
  state.busy = true;
  await act(async () => { row("a.txt").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
  await history(row("b.txt"));
  expect(state.filelog).toHaveBeenCalledExactlyOnceWith(b, null);
  await act(async () => show("pending"));
  expect(row("b.txt").getAttribute("aria-pressed") === "true").toBe(true);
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
  const selected = [...host.querySelectorAll<HTMLElement>("[data-tree-path]")].filter(node => node.getAttribute("aria-current") === "true");
  expect(selected.map(node => node.dataset.treePath)).toEqual([b]);
  await act(async () => show("pending"));
  expect(filter().value).toBe("b.txt");
  expect(row("b.txt", shelved).getAttribute("aria-pressed") === "true").toBe(true);
});
