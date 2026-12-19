// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { P4TreeCacheProvider } from "./p4-tree-cache";
import { P4Files } from "./p4-files";
import { P4Header } from "./p4-header";
import { SyncSelectionProvider } from "@/state/p4-sync-selection";
import { TooltipProvider } from "@/components/ui/tooltip";
import { requestWorkspaceAction, revealFile, showTree } from "@/lib/p4-navigation";
import { gitApi } from "@/lib/git";
import { normalizeRepoPath } from "@/lib/format";
import { defaultPrefs } from "@/lib/prefs";
import { setLanguagePreference } from "@/i18n";
import type { P4DirEntry, P4EntryStatus, P4FileSearch } from "@/types/p4";
import type { DiffEntry } from "./p4-diff-stack";

const actions=vi.hoisted(()=>({fileAction:vi.fn(),listDir:vi.fn(),listDepot:vi.fn(),status:vi.fn(),search:vi.fn(),closeSearch:vi.fn(),cancel:vi.fn(),reconcile:vi.fn(),openClean:vi.fn(),epoch:0,connection:{root:"/workspace",port:"server:1666",user:"alice",client:"client",stream:""}}));
const prefs = { ...defaultPrefs, panelLayouts: { ...defaultPrefs.panelLayouts, p4Files: { "p4-tree": 32, "p4-file-main": 68 } } };
const updatePanelLayout = vi.fn();
const navigation = vi.hoisted(() => ({
  offline: false, disconnected: false,
  sync: vi.fn(),
  locate: vi.fn(),
  pending: [{ id: "123", files: [
    { localPath: "/workspace/cache/deep/file.txt", shelved: false },
    { localPath: "/workspace/cache-extra/file.txt", shelved: false },
    { localPath: "/workspace/cache/shelf.txt", shelved: true },
  ] }], selectChange: vi.fn(), selectSubmitted: vi.fn(), setView: vi.fn(),
  onJump: vi.fn(), searchSubmitted: vi.fn(), searchDepot: vi.fn(),
}));
vi.mock("@/state/workspace-context", () => ({
  useWorkspaceSelect: (select: (state: object) => unknown) => select({ prefs }),
  useWorkspacePick: () => ({ updatePanelLayout }),
}));
vi.mock("@/state/p4-context", () => ({
  useP4: () => ({ ...navigation, connection: actions.connection }),
  useP4Pick: () => ({
    ...navigation, connection: actions.connection, fileAction: actions.fileAction, listDir: actions.listDir,
    listDepot: actions.listDepot, reconcile: actions.reconcile, openClean: actions.openClean, filesEpoch: actions.epoch, busy: false,
  }),
}));
vi.mock("@/lib/p4", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/p4")>(),
  p4Api: {
    locate: navigation.locate,
    listingStatus: actions.status, openWorkspaceSearch: async () => ({ page: actions.search, close: actions.closeSearch }),
    cancelDepotSearch: actions.cancel, searchSubmitted: navigation.searchSubmitted, searchDepot: navigation.searchDepot,
  },
}));
vi.mock("@/components/p4/p4-file-history",()=>({P4FileHistory:({path}:{path:string})=><div data-file-history={path}/> }));
vi.mock("@/components/p4/p4-file-view",()=>({P4FileView:({path}:{path:string})=><div data-file-view={path}/> }));
vi.mock("@/components/p4/p4-directory-history",()=>({P4DirectoryHistory:({path}:{path:string})=><div data-directory-history={path}/> }));
vi.mock("./p4-diff-stack", () => ({
  P4DiffStack: ({ files, onClose }: { files: DiffEntry[]; onClose: () => void }) =>
    <button data-stack={JSON.stringify(files.map(file => file.source))} onClick={onClose}>Close diff</button>,
}));
let root:Root,container:HTMLDivElement,sequence=0;
function entry(name:string,dir=false,ignored=false):P4DirEntry {return {name:name.split("/").at(-1)!,path:`/workspace/${name}`,dir,ignored,status:"",detail:""};}
function rows(path:string) {return [...container.querySelectorAll<HTMLButtonElement>('button[data-tree-path]')].filter(row=>row.dataset.treePath===path);}
async function render(visible = true) {await act(async()=>root.render(<TooltipProvider><P4TreeCacheProvider>{visible && <P4Files onJump={navigation.onJump}/>}</P4TreeCacheProvider></TooltipProvider>));}
beforeEach(()=>{
  navigation.offline = false;
  navigation.disconnected = false;
  prefs.p4TreeOrder = defaultPrefs.p4TreeOrder;
  vi.stubGlobal("ResizeObserver",class {observe(){} unobserve(){} disconnect(){}});
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});setLanguagePreference("en");vi.resetAllMocks();actions.epoch=0;actions.connection={...actions.connection,root:"/workspace",client:`client-${++sequence}`};
  actions.listDir.mockImplementation(async (relative:string)=>relative ? [entry(`${relative}/child.txt`)] : [entry("cache",true,true),entry("output.tmp",false,true)]);actions.status.mockResolvedValue([]);actions.cancel.mockResolvedValue(undefined);
  actions.listDepot.mockResolvedValue([]);
  actions.closeSearch.mockResolvedValue(undefined);
  container=document.createElement("div");document.body.append(container);root=createRoot(container);
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.useRealTimers();vi.restoreAllMocks();});

async function treeSearch() {
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Search files"]')?.click());
  const input = container.querySelector<HTMLInputElement>("input")!;
  return {
    input,
    type: (text: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }),
    press: (key: string, options?: KeyboardEventInit) => act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key, ...options }));
    }),
  };
}

it("opens search on demand and cancels a pending read when closed", async () => {
  vi.useFakeTimers();
  await render();
  expect(container.querySelector("input")).toBeNull();
  const { input, type, press } = await treeSearch();
  expect(document.activeElement).toBe(input);
  expect(container.querySelector('[aria-label="File tree"]')).toBeNull();
  await type("main");
  await press("Escape");
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(container.querySelector("input")).toBeNull();
  expect(document.activeElement).toBe(container.querySelector('[aria-label="Search files"]'));
  expect(actions.search).not.toHaveBeenCalled();
});

it("restores the tree on demand or for a changelist jump without hiding both panels", async () => {
  await render();
  const toggle = async (label: string) => act(async () => container.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click());
  await toggle("Hide preview");
  await toggle("Hide file tree");
  expect(container.querySelector("#p4-tree")?.hasAttribute("hidden")).toBe(true);
  expect(container.querySelector("#p4-file-main")?.hasAttribute("hidden")).toBe(false);
  await restart();
  await toggle("Show file tree");
  expect(container.querySelector('[aria-label="Show preview"]')).not.toBeNull();
  await toggle("Hide file tree");
  await act(async () => requestWorkspaceAction("jump"));
  expect(container.querySelector("#p4-tree")?.hasAttribute("hidden")).toBe(false);
  expect(container.querySelector<HTMLInputElement>("input")?.value).toBe("#");
});

function renderTreeWithToolbar() {
  return act(async () => root.render(<TooltipProvider><SyncSelectionProvider>
    <P4Header /><P4TreeCacheProvider><P4Files /></P4TreeCacheProvider>
  </SyncSelectionProvider></TooltipProvider>));
}

it("only enables toolbar Get Latest for the active file or recursive folder", async () => {
  const sync = () => container.querySelector<HTMLButtonElement>('button[aria-label="Get latest"]')!;
  actions.listDepot.mockResolvedValue([{ ...entry("project", true), path: "//project" }]);
  await renderTreeWithToolbar();
  expect(sync().disabled).toBe(true);
  await act(async () => rows("/workspace/output.tmp")[0].click());
  await act(async () => sync().click());
  expect(navigation.sync).toHaveBeenCalledExactlyOnceWith(["/workspace/output.tmp"]);
  await act(async () => rows("/workspace/cache")[0].click());
  await act(async () => sync().click());
  expect(navigation.sync).toHaveBeenLastCalledWith(["/workspace/cache/..."]);
  await act(async () => showTree("depot"));
  expect(sync().disabled).toBe(true);
  await act(async () => rows("//")[0].click());
  expect(sync().disabled).toBe(true);
  await act(async () => rows("//project")[0].click());
  await act(async () => sync().click());
  expect(navigation.sync).toHaveBeenLastCalledWith(["//project/..."]);
  await (await treeSearch()).type("other");
  expect(sync().disabled).toBe(true);
  expect(navigation.sync).toHaveBeenCalledTimes(3);
});

it("keeps multi-file Get Latest exact and drops old selections when switching clients", async () => {
  actions.listDir.mockResolvedValue([entry("one.txt"), entry("src", true), entry("two.txt")]);
  await renderTreeWithToolbar();
  const sync = container.querySelector<HTMLButtonElement>('button[aria-label="Get latest"]')!;
  await clickFile("/workspace/one.txt");
  await clickFile("/workspace/two.txt", { shiftKey: true });
  await act(async () => sync.click());
  expect(navigation.sync).toHaveBeenCalledExactlyOnceWith(["/workspace/one.txt", "/workspace/two.txt"]);
  actions.connection = { ...actions.connection, client: "second-client" };
  await renderTreeWithToolbar();
  expect(sync.disabled).toBe(true);
  await act(async () => sync.click());
  expect(navigation.sync).toHaveBeenCalledOnce();
});

it("filters numbers and paths, then jumps to a loaded change only on explicit Enter", async () => {
  vi.useFakeTimers();
  actions.search.mockResolvedValue({ hits: [entry("123.txt")], truncated: false, scope: "" });
  await render();
  const { input, type, press } = await treeSearch();
  await type("123");
  await press("Enter");
  await act(async () => vi.advanceTimersByTimeAsync(250));
  expect(rows("/workspace/123.txt")).toHaveLength(1);
  for (const text of ["file#123", "#123.txt", "CL123", "CL 123 extra", "#0"]) {
    await type(text);
    await press("Enter");
  }
  await type("#123");
  await act(async () => vi.advanceTimersByTimeAsync(250));
  expect(actions.search).toHaveBeenCalledOnce();
  expect(container.textContent).toContain("Go to changelist #123");
  await press("Enter", { isComposing: true });
  await press("Enter", { keyCode: 229 });
  expect(navigation.setView).not.toHaveBeenCalled();
  await press("Enter");
  expect(navigation.searchSubmitted).not.toHaveBeenCalled();
  expect(navigation.selectChange).toHaveBeenCalledExactlyOnceWith("123");
  expect(navigation.onJump).toHaveBeenCalledExactlyOnceWith({ view: "pending", change: navigation.pending[0] });
  expect(navigation.setView).toHaveBeenCalledExactlyOnceWith("pending");
  expect(input.value).toBe("");
});

it("focuses Depot search from the palette and only opens an exact submitted result", async () => {
  vi.useFakeTimers();
  await render();
  await act(async () => showTree("depot"));
  const { input, type, press } = await treeSearch();
  await act(async () => requestWorkspaceAction("jump"));
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(document.activeElement).toBe(input);
  expect(input.value).toBe("#");
  expect(input.selectionStart).toBe(1);
  const change = { id: "75" };
  navigation.searchSubmitted.mockResolvedValueOnce({ changes: [{ id: "175" }] })
    .mockResolvedValueOnce({ changes: [change] });
  await type("CL 75");
  await act(async () => vi.advanceTimersByTimeAsync(500));
  expect(navigation.searchDepot).not.toHaveBeenCalled();
  expect(navigation.searchSubmitted).not.toHaveBeenCalled();
  await press("Enter");
  expect(navigation.searchSubmitted).toHaveBeenCalledExactlyOnceWith(actions.connection, "", "", "75", null, 1, 1);
  expect(container.querySelector('[role="alert"]')?.textContent).toBe("Changelist not found.");
  expect(navigation.setView).not.toHaveBeenCalled();
  await press("Enter");
  expect(navigation.selectSubmitted).toHaveBeenCalledExactlyOnceWith("75");
  expect(navigation.onJump).toHaveBeenCalledExactlyOnceWith({ view: "submitted", change });
  expect(navigation.setView).toHaveBeenCalledExactlyOnceWith("submitted");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("ignores an outstanding lookup after editing the search or leaving the workspace", async () => {
  await render();
  const { type, press } = await treeSearch();
  for (const cancel of [() => type("other"), () => render(false)]) {
    let finish!: () => void;
    navigation.searchSubmitted.mockReturnValueOnce(new Promise(resolve => {
      finish = () => resolve({ changes: [{ id: "75" }] });
    }));
    await type("#75");
    await press("Enter");
    await press("Enter");
    await cancel();
    await act(async () => finish());
  }
  expect(navigation.searchSubmitted).toHaveBeenCalledTimes(2);
  expect(navigation.selectSubmitted).not.toHaveBeenCalled();
  expect(navigation.setView).not.toHaveBeenCalled();
});

it("refreshes workspace revisions after sync and rejects a late status from before sync", async () => {
  const path = "/workspace/output.tmp";
  const status = { path, status: "current", detail: "", haveRev: 8, headRev: 8 };
  let finish!: (rows: P4EntryStatus[]) => void;
  actions.status.mockReturnValueOnce(new Promise<P4EntryStatus[]>(resolve => { finish = resolve; }))
    .mockResolvedValueOnce([status]);
  await render();
  expect(rows(path)[0].textContent).toBe("output.tmp");
  actions.epoch++;
  await render();
  expect(rows(path)[0].textContent).toBe("output.tmp8/8");
  await act(async () => finish([{ ...status, status: "stale", haveRev: 3 }]));
  expect(rows(path)[0].textContent).toBe("output.tmp8/8");
  expect(rows(path)[0].querySelector('[aria-label="Have revision 8 · Head revision 8"]')).not.toBeNull();
  actions.epoch++;
  await render();
  expect(rows(path)[0].textContent).toBe("output.tmp");
});

it("distinguishes depot files by case on Windows and separates unknown from unsynced", async () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");
  actions.listDepot.mockImplementation(async (path: string) => path
    ? ["A", "a"].map(name => ({ ...entry(name), path: `//depot/${name}`, headRev: 7 }))
    : [{ ...entry("depot", true), path: "//depot" }]);
  actions.status.mockImplementation(async (_connection, _path, depot) => depot
    ? [{ path: "//depot/a", status: "stale", haveRev: 0, headRev: 7, detail: "" }] : []);
  await render();
  await act(async () => [...container.querySelectorAll("button")].find(button => button.textContent === "Depot")!.click());
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Expand depot"]')!.click());
  expect(rows("//depot/A")[0].textContent).toContain("?/7");
  expect(rows("//depot/a")[0].textContent).toContain("–/7");
  expect(rows("//depot/a")[0].querySelector('[aria-label="Not synced"]')).not.toBeNull();
});

it("keeps a selected Depot deletion visible alongside a resolve warning and its revision", async () => {
  const path = "//depot/old.ts";
  actions.listDepot.mockImplementation(async (directory: string) => directory
    ? [{ ...entry("old.ts"), path }] : [{ ...entry("depot", true), path: "//depot" }]);
  actions.status.mockImplementation(async (_connection, _path, depot) => depot ? [{
    path, status: "conflict", detail: "Needs resolve\nMarked for delete", haveRev: 4, headRev: 4,
  }] : []);
  await render();
  await act(async () => [...container.querySelectorAll("button")].find(button => button.textContent === "Depot")!.click());
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Expand depot"]')!.click());
  await act(async () => rows(path)[0].click());
  const row = rows(path)[0];
  expect(row.getAttribute("aria-current")).toBe("true");
  expect(row.classList.contains("p4-selected-row")).toBe(true);
  expect(row.querySelector('[aria-label="Needs resolve"]')).not.toBeNull();
  expect(row.querySelector('[aria-label="Marked for delete"]')).not.toBeNull();
  const name = row.querySelector(".truncate.text-diff-del")!;
  expect(name.textContent).toBe("old.ts");
  expect(name.nextElementSibling?.textContent).toBe("4/4");
});

it("keeps concurrent edit and stale states in search, then refreshes the active query", async () => {
  vi.useFakeTimers();
  const hit = { ...entry("cache/result.ts"), status: "stale", openedForEdit: true, haveRev: 3, headRev: 8 };
  actions.search.mockResolvedValueOnce({ hits: [hit], truncated: false, scope: "" })
    .mockResolvedValueOnce({ hits: [{ ...hit, status: "edit", haveRev: 8 }], truncated: false, scope: "" });
  await render();
  const input = (await treeSearch()).input;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "result");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(250));
  const row = () => rows(hit.path).at(-1)!;
  expect(row().textContent).toContain("3/8");
  expect(row().querySelector('[aria-label="Not latest"]')).not.toBeNull();
  expect(row().querySelector(".truncate.text-status-edit")?.textContent).toBe("result.ts");
  expect(row().querySelector('[aria-label="Checked out for edit"]')).not.toBeNull();
  actions.epoch++;
  await render();
  await act(async () => vi.advanceTimersByTimeAsync(250));
  expect(row().textContent).toContain("8/8");
  expect(row().querySelectorAll('[aria-label="Checked out for edit"]')).toHaveLength(1);
  expect(row().querySelector(".truncate.text-status-edit")?.textContent).toBe("result.ts");
});

it("orders the tabs independently of the active tree and reopens on Workspace", async () => {
  const tabs = () => [...container.querySelectorAll('[aria-label="File tree"] button')].map(button => button.textContent);
  const depot = () => [...container.querySelectorAll("button")].find(button => button.textContent?.trim() === "Depot")!;
  await render();
  expect(tabs()).toEqual(["Depot", "Workspace"]);
  expect(depot().getAttribute("aria-pressed")).toBe("false");
  await act(async () => depot().click());
  prefs.p4TreeOrder = "workspaceFirst";
  await render();
  expect(tabs()).toEqual(["Workspace", "Depot"]);
  expect(depot().getAttribute("aria-pressed")).toBe("true");
  await act(async () => root.render(null));
  await render();
  expect(depot().getAttribute("aria-pressed")).toBe("false");
});

it("restores the saved split and file history without remounting or saving a collapsed layout", async () => {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    return this.id === "p4-tree" ? 320 : 680;
  });
  await render();
  await act(async () => showTree("depot", "//depot/src/app.ts"));
  const toggle = container.querySelector<HTMLButtonElement>('[aria-label="Hide preview"]')!;
  const preview = document.getElementById(toggle.getAttribute("aria-controls")!)!;
  const history = preview.querySelector('[data-file-history="//depot/src/app.ts"]')!;
  expect(history).not.toBeNull();
  expect(preview.style.flexGrow).toBe("68");
  await act(async () => toggle.click());
  expect(preview.hidden).toBe(true);
  expect(container.querySelector<HTMLElement>('[role="separator"]')!.hidden).toBe(true);
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(toggle.getAttribute("aria-label")).toBe("Show preview");
  await act(async () => toggle.click());
  expect(preview.hidden).toBe(false);
  expect(preview.contains(history)).toBe(true);
  expect(preview.style.flexGrow).toBe("68");
  expect(updatePanelLayout).not.toHaveBeenCalled();
});

it("shows the leaf and copies the exact selected local or depot path", async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  const local = "C:\\workspace\\My File.txt";
  const depot = "//depot/src/My File.txt";
  actions.connection = { ...actions.connection, root: "C:\\workspace" };
  actions.listDir.mockResolvedValue([{ ...entry("My File.txt"), path: local }]);
  actions.listDepot.mockResolvedValue([{ ...entry("My File.txt"), path: depot }]);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  try {
    await render();
    const copy = () => container.querySelector<HTMLButtonElement>('[aria-label="Copy path"]');
    expect(copy()).toBeNull();
    await act(async () => rows(local)[0].click());
    expect(copy()!.textContent).toBe("My File.txt");
    await act(async () => copy()!.focus());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(local);
    await act(async () => copy()!.blur());
    await act(async () => copy()!.click());
    expect(writeText).toHaveBeenLastCalledWith(local);
    await act(async () => showTree("depot"));
    await act(async () => rows(depot)[0].click());
    expect(copy()!.textContent).toBe("My File.txt");
    await act(async () => copy()!.click());
    expect(writeText).toHaveBeenLastCalledWith(depot);
  } finally {
    Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("keeps other views visible and opens an explicit history request after hiding the preview", async () => {
  await render();
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Hide preview"]')!.click());
  const show = async (child: string | null) => act(async () => root.render(
    <TooltipProvider><P4TreeCacheProvider><P4Files>{child}</P4Files></P4TreeCacheProvider></TooltipProvider>
  ));
  await show("Pending");
  const main = document.getElementById("p4-file-main")!;
  expect(main.hidden).toBe(false);
  expect(main.textContent).toBe("Pending");
  await show(null);
  expect(main.hidden).toBe(true);
  await act(async () => showTree("depot", "//depot/src/app.ts"));
  expect(main.hidden).toBe(false);
  expect(main.querySelector('[data-file-history="//depot/src/app.ts"]')).not.toBeNull();
});

it("scopes directory reconciliation and cleanup to the right-clicked folder", async () => {
  await render();
  async function openMenu() {
    await act(async () => rows("/workspace/cache")[0].dispatchEvent(new MouseEvent("contextmenu", {bubbles:true,button:2})));
  }
  function item(label: string) {
    const found = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent?.trim() === label);
    expect(found, `Missing menu item: ${label}`).toBeDefined();
    return found!;
  }
  await openMenu();
  await act(async () => item("Reconcile").click());
  expect(actions.reconcile).toHaveBeenCalledExactlyOnceWith("/workspace/cache");
  await openMenu();
  expect(document.querySelector('[role="menu"]')?.textContent).not.toContain("Clean workspace");
  await act(async () => item("Clean").click());
  expect(actions.openClean).toHaveBeenCalledExactlyOnceWith("/workspace/cache");
  await act(async () => rows("/workspace/output.tmp")[0].dispatchEvent(new MouseEvent("contextmenu", {bubbles:true,button:2})));
  const labels = [...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent?.trim());
  expect(labels).not.toContain("Reconcile");
  expect(labels).not.toContain("Clean");
});

it("lets versioned status override ignore rules while keeping local files muted",async()=>{
  actions.listDir.mockResolvedValue([entry("cache",true,true),entry("output.tmp",false,true),entry("local.tmp",false,true)]);
  let finish!:(statuses:P4EntryStatus[])=>void;actions.status.mockReturnValue(new Promise<P4EntryStatus[]>(resolve=>{finish=resolve;}));
  await render();expect(rows("/workspace/output.tmp")[0].classList.contains("text-muted-foreground")).toBe(true);
  await act(async()=>finish([{path:"/workspace/output.tmp",status:"current",detail:"Up to date"}]));
  expect(rows("/workspace/output.tmp")[0].classList.contains("text-muted-foreground")).toBe(false);
  expect(rows("/workspace/local.tmp")[0].classList.contains("text-muted-foreground")).toBe(true);
  expect(rows("/workspace/cache")[0].classList.contains("text-muted-foreground")).toBe(true);
});

it("keeps known versioned styling during refresh and reapplies rules after a file becomes local",async()=>{
  actions.listDir.mockResolvedValue([entry("tracked.tmp",false,true),entry("added.tmp",false,true)]);
  actions.status.mockResolvedValue([{path:"/workspace/tracked.tmp",status:"current",detail:"Up to date"},{path:"/workspace/added.tmp",status:"add",detail:"Marked for add"}]);
  await render();
  let finish!:(statuses:P4EntryStatus[])=>void;
  actions.status.mockReturnValue(new Promise<P4EntryStatus[]>(resolve=>{finish=resolve;}));
  actions.epoch+=1;await render();
  expect(rows("/workspace/tracked.tmp")[0].classList.contains("text-muted-foreground")).toBe(false);
  expect(rows("/workspace/added.tmp")[0].classList.contains("text-muted-foreground")).toBe(false);
  expect(rows("/workspace/added.tmp")[0].querySelector(".truncate.text-diff-add")?.textContent).toBe("added.tmp");
  await act(async()=>finish([{path:"/workspace/tracked.tmp",status:"current",detail:"Up to date"}]));
  expect(rows("/workspace/tracked.tmp")[0].classList.contains("text-muted-foreground")).toBe(false);
  expect(rows("/workspace/added.tmp")[0].classList.contains("text-muted-foreground")).toBe(true);
  expect(rows("/workspace/added.tmp")[0].querySelector(".text-diff-add")).toBeNull();
});

it.each([false,true])("keeps containers of versioned files visible (Windows: %s)",async(windows)=>{
  if(windows){vi.spyOn(navigator,"userAgent","get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");actions.connection={...actions.connection,root:"C:\\workspace"};}
  const path=(relative:string)=>windows ? `C:\\workspace\\${relative.replace(/\//g,"\\")}` : `/workspace/${relative}`;
  const item=(relative:string,dir=false)=>({...entry(relative,dir,true),path:path(relative)});
  actions.listDir.mockImplementation(async(relative:string)=>relative ? [item("cache/tracked.tmp"),item("cache/local.tmp")] : [item("cache",true)]);
  actions.status.mockImplementation(async(_connection:unknown,directory:string)=>directory ? [{path:path("cache/tracked.tmp"),status:"current",detail:"Up to date"}] : []);
  await render();expect(rows(path("cache"))[0].classList.contains("text-muted-foreground")).toBe(true);
  await act(async()=>container.querySelector<HTMLButtonElement>('button[aria-label="Expand cache"]')!.click());
  expect(rows(path("cache"))[0].classList.contains("text-muted-foreground")).toBe(false);
  expect(rows(path("cache/tracked.tmp"))[0].classList.contains("text-muted-foreground")).toBe(false);
  expect(rows(path("cache/local.tmp"))[0].classList.contains("text-muted-foreground")).toBe(true);
});

it("keeps ignored directories, files, and exclusions distinct in filtered results",async()=>{
  vi.useFakeTimers();actions.search.mockResolvedValue({hits:[entry("cache",true,true),entry("cache/output.tmp",false,true),entry("cache/keep.txt")],truncated:false,scope:""});
  await render();const input=(await treeSearch()).input;
  await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,"cache");input.dispatchEvent(new Event("input",{bubbles:true}));});
  await act(async()=>vi.advanceTimersByTimeAsync(250));
  expect(rows("/workspace/cache").at(-1)!.classList.contains("text-muted-foreground")).toBe(true);
  expect(rows("/workspace/cache/output.tmp").at(-1)!.classList.contains("text-muted-foreground")).toBe(true);
  expect(rows("/workspace/cache/keep.txt").at(-1)!.classList.contains("text-muted-foreground")).toBe(false);
});

it("shows names before status arrives and discards results after a query change", async () => {
  vi.useFakeTimers();
  const page = (name: string): P4FileSearch => ({ hits: [entry(name)], truncated: false, scope: "" });
  let finish!: (page: P4FileSearch) => void;
  actions.search.mockImplementationOnce((names: (page: P4FileSearch) => void) => {
    names(page("first-hit"));
    return new Promise<P4FileSearch>(resolve => { finish = resolve; });
  }).mockResolvedValueOnce(page("second-hit"));
  await render();
  const input = (await treeSearch()).input;
  async function query(term: string) {
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, term);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => vi.advanceTimersByTimeAsync(250));
  }
  await query("first");
  expect(rows("/workspace/first-hit")).toHaveLength(1);
  await query("second");
  expect(actions.closeSearch).toHaveBeenCalledTimes(2);
  await act(async () => finish(page("stale-hit")));
  expect(rows("/workspace/second-hit")).toHaveLength(1);
  expect(rows("/workspace/stale-hit")).toHaveLength(0);
});

it("recognizes versioned Windows paths despite different casing and separators",async()=>{
  vi.spyOn(navigator,"userAgent","get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64)");actions.connection={...actions.connection,root:"C:\\workspace"};
  actions.listDir.mockResolvedValue([{...entry("output.tmp",false,true),path:"C:\\workspace\\output.tmp"}]);
  actions.status.mockResolvedValue([{path:"c:/WORKSPACE/OUTPUT.tmp",status:"current",detail:"Up to date"}]);
  await render();expect(rows("C:\\workspace\\output.tmp")[0].classList.contains("text-muted-foreground")).toBe(false);
});

it("selects folder history on a single click and expands only with an arrow or double click",async()=>{
  await render();await act(async()=>rows("/workspace/output.tmp")[0].click());
  const arrow=()=>container.querySelector<HTMLButtonElement>('button[aria-label="Expand cache"],button[aria-label="Collapse cache"]')!;
  await act(async()=>arrow().click());
  expect(container.querySelector('[data-file-view="/workspace/output.tmp"]')).not.toBeNull();
  expect(rows("/workspace/cache")[0].getAttribute("aria-expanded")).toBe("true");
  await act(async()=>rows("/workspace/cache")[0].click());
  expect(container.querySelector('[data-directory-history="/workspace/cache"]')).not.toBeNull();
  expect(rows("/workspace/cache")[0].getAttribute("aria-expanded")).toBe("true");
  await act(async()=>{
    const folder=rows("/workspace/cache")[0];
    folder.dispatchEvent(new MouseEvent("click",{bubbles:true,detail:1}));
    folder.dispatchEvent(new MouseEvent("click",{bubbles:true,detail:2}));
    folder.dispatchEvent(new MouseEvent("dblclick",{bubbles:true,detail:2}));
  });
  expect(rows("/workspace/cache")[0].getAttribute("aria-expanded")).toBe("false");
  expect(container.querySelector('[data-directory-history="/workspace/cache"]')).not.toBeNull();
  expect(actions.listDir.mock.calls.filter(([path])=>path==="cache")).toHaveLength(1);
});

it("shows names while ignore rules load and honors a collapse during that read", async () => {
  let finish!: (entries: P4DirEntry[]) => void;
  actions.listDir.mockImplementation((relative: string, names: (entries: P4DirEntry[]) => void) => {
    if (!relative) return Promise.resolve([entry("cache", true)]);
    names([entry("cache/local.tmp")]);
    return new Promise<P4DirEntry[]>(resolve => { finish = resolve; });
  });
  await render();
  const arrow = () => container.querySelector<HTMLButtonElement>('button[aria-label="Expand cache"],button[aria-label="Collapse cache"]')!;
  await act(async () => arrow().click());
  expect(rows("/workspace/cache/local.tmp")).toHaveLength(1);
  await act(async () => arrow().click());
  await act(async () => finish([entry("cache/local.tmp", false, true)]));
  expect(rows("/workspace/cache/local.tmp")).toHaveLength(0);
  await act(async () => arrow().click());
  expect(rows("/workspace/cache/local.tmp")[0].classList.contains("text-muted-foreground")).toBe(true);
  expect(actions.listDir.mock.calls.filter(([path]) => path === "cache")).toHaveLength(1);
});

it("shows the workspace root above its children and opens its full history without reloading on collapse", async () => {
  await render();
  const folder = rows("/workspace")[0];
  expect(folder.textContent).toBe("workspace");
  expect(folder.style.paddingLeft).toBe("8px");
  expect(rows("/workspace/cache")[0].style.paddingLeft).toBe("20px");
  await act(async () => folder.click());
  expect(container.querySelector('[data-directory-history="/workspace"]')).not.toBeNull();
  expect(container.querySelector('[role="group"][aria-label="File view"]')).toBeNull();
  expect(folder.getAttribute("aria-expanded")).toBe("true");
  const calls = actions.listDir.mock.calls.length;
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Collapse workspace"]')!.click());
  expect(folder.getAttribute("aria-expanded")).toBe("false");
  expect(rows("/workspace/cache")[0].closest('[hidden]')).not.toBeNull();
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Expand workspace"]')!.click());
  expect(actions.listDir).toHaveBeenCalledTimes(calls);
  expect(container.querySelector('[data-directory-history="/workspace"]')).not.toBeNull();
});

it("opens a depot folder after its listing succeeds and reuses that listing", async () => {
  let finish!: (files: P4DirEntry[]) => void;
  actions.listDepot.mockImplementation((path: string) => path
    ? new Promise<P4DirEntry[]>(resolve => { finish = resolve; })
    : Promise.resolve([{ ...entry("depot", true), path: "//depot" }]));
  await render();
  await act(async () => [...container.querySelectorAll("button")].find(button => button.textContent === "Depot")!.click());
  const arrow = () => container.querySelector<HTMLButtonElement>('button[aria-label="Expand depot"],button[aria-label="Collapse depot"]')!;
  await act(async () => arrow().click());
  expect(rows("//depot")[0].getAttribute("aria-expanded")).toBe("false");
  await act(async () => arrow().click());
  await act(async () => finish([{ ...entry("child.txt"), path: "//depot/child.txt" }]));
  expect(rows("//depot/child.txt")).toHaveLength(1);
  await act(async () => arrow().click());
  await act(async () => arrow().click());
  expect(rows("//depot/child.txt")).toHaveLength(1);
  expect(actions.listDepot.mock.calls.filter(([path]) => path === "//depot")).toHaveLength(1);
});

it("shows a selectable depot root above every depot and limits its menu to read-only actions", async () => {
  actions.listDepot.mockResolvedValue([{ name: "depot", path: "//depot", dir: true, ignored: false, status: "", detail: "" }]);
  await render();
  await act(async () => [...container.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "Depot")!.click());
  const folder = rows("//")[0];
  expect(folder.textContent).toBe("//");
  expect(rows("//depot")[0].style.paddingLeft).toBe("20px");
  await act(async () => folder.click());
  expect(container.querySelector('[data-directory-history="//"]')).not.toBeNull();
  expect(container.querySelector('[role="group"][aria-label="File view"]')).toBeNull();
  await act(async () => folder.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })));
  expect([...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent)).toEqual(["Diff opened files in folder", "History"]);
});

it("keeps filtered matches below the workspace root", async () => {
  vi.useFakeTimers();
  actions.search.mockResolvedValue({ hits: [entry("cache", true), entry("cache/output.tmp")], truncated: false, scope: "" });
  await render();
  const input = (await treeSearch()).input;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "cache");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(250));
  const folder = rows("/workspace").at(-1)!;
  expect(folder.closest('[hidden]')).toBeNull();
  expect(rows("/workspace/cache").at(-1)!.style.paddingLeft).toBe("20px");
  await act(async () => folder.click());
  expect(container.querySelector('[data-directory-history="/workspace"]')).not.toBeNull();
});

it("shows the view switch only for files and preserves their selected mode across directory selections", async () => {
  await render();
  expect(container.querySelector('[role="group"][aria-label="File view"]')).toBeNull();
  await act(async () => rows("/workspace/output.tmp")[0].click());
  const views = container.querySelector('[role="group"][aria-label="File view"]')!;
  const file = [...views.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "File")!;
  const history = [...views.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "History")!;
  expect(file.getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector('[data-file-view="/workspace/output.tmp"]')).not.toBeNull();
  expect(container.querySelector('[data-file-history]')).toBeNull();
  await act(async () => history.click());
  expect(container.querySelector('[data-file-history="/workspace/output.tmp"]')).not.toBeNull();
  expect(container.querySelector('[data-file-view]')).toBeNull();
  await act(async () => file.click());
  await act(async () => rows("/workspace/cache")[0].click());
  expect(container.querySelector('[role="group"][aria-label="File view"]')).toBeNull();
  expect(container.querySelector('[data-directory-history="/workspace/cache"]')).not.toBeNull();
  await act(async () => rows("/workspace/output.tmp")[0].click());
  const restored = container.querySelector('[role="group"][aria-label="File view"]')!;
  const restoredFile = [...restored.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "File")!;
  const restoredHistory = [...restored.querySelectorAll<HTMLButtonElement>("button")].find(button => button.textContent === "History")!;
  expect(restoredFile.disabled).toBe(false);
  expect(restoredFile.getAttribute("aria-pressed")).toBe("true");
  await act(async () => restoredHistory.click());
  await act(async () => rows("/workspace/cache")[0].click());
  expect(container.querySelector('[role="group"][aria-label="File view"]')).toBeNull();
  await act(async () => rows("/workspace/output.tmp")[0].click());
  const finalHistory = [...container.querySelectorAll<HTMLButtonElement>('[role="group"][aria-label="File view"] button')].find(button => button.textContent === "History")!;
  expect(finalHistory.getAttribute("aria-pressed")).toBe("true");
  expect(container.querySelector('[data-file-history="/workspace/output.tmp"]')).not.toBeNull();
});

it("restores expanded folders only for the same stream", async () => {
  await render();
  await act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="Expand cache"]')!.click());
  await render(false);
  await render();
  expect(rows("/workspace/cache/child.txt")).toHaveLength(1);
  actions.connection = {...actions.connection, stream: "//example/next"};
  await render();
  expect(rows("/workspace/cache/child.txt")).toHaveLength(0);
  expect(rows("/workspace/cache")[0].getAttribute("aria-expanded")).toBe("false");
});

async function restart() {
  await act(async () => root.render(null));
  actions.connection = { ...actions.connection };
  await render();
}

function arrow(label: string) {
  return act(async () => container.querySelector<HTMLButtonElement>('button[aria-label="' + label + '"]')!.click());
}

function mappedFolders() {
  const local = "/workspace/code";
  const depot = "//Assets/Main/Sources";
  const nested = { local: local + "/ui", depot: depot + "/Widgets" };
  const mapping = { local, depot };
  const item = (path: string, dir = true) => ({ ...entry(path, dir), path });
  actions.listDir.mockImplementation(async path => !path ? [entry("code", true)]
    : path === "code" ? [entry("code/ui", true)] : [entry("code/ui/view.ts")]);
  actions.listDepot.mockImplementation(async path => {
    if (!path) return [item("//Assets")];
    if (path === "//Assets") return [item("//Assets/Main")];
    if (path === "//Assets/Main") return [item(depot)];
    if (path === depot) return [item(nested.depot)];
    return [item(nested.depot + "/view.ts", false)];
  });
  navigation.locate.mockImplementation(async (_, spec: string) => {
    for (const pair of [mapping, nested]) {
      if (spec === pair.local + "/..." || spec === pair.depot + "/...") return pair;
    }
    throw new Error("Not mapped");
  });
  return { mapping, nested };
}

it("mirrors nested mapped toggles both ways, restoring the other tree before its first visit", async () => {
  const { mapping, nested } = mappedFolders();
  await render();
  await arrow("Expand code");
  await arrow("Expand ui");
  expect(actions.listDepot).not.toHaveBeenCalled();
  await restart();
  await act(async () => showTree("depot"));
  expect(rows(nested.depot + "/view.ts")).toHaveLength(1);
  expect(navigation.locate).toHaveBeenCalledTimes(2);
  await arrow("Collapse Widgets");
  await act(async () => showTree("workspace"));
  expect(rows(nested.local + "/view.ts")).toHaveLength(0);
  expect(rows(nested.local)).toHaveLength(1);
  await act(async () => showTree("depot"));
  await arrow("Expand Widgets");
  await restart();
  expect(rows(nested.local + "/view.ts")).toHaveLength(1);
  await arrow("Collapse code");
  await restart();
  await act(async () => showTree("depot"));
  expect(rows(mapping.depot)).toHaveLength(1);
  expect(rows(nested.depot)).toHaveLength(0);
  await arrow("Expand Sources");
  await act(async () => showTree("workspace"));
  expect(rows(nested.local + "/view.ts")).toHaveLength(1);
});

it("opens local ancestors from a nested depot mapping without guessing unmapped parents", async () => {
  const { nested } = mappedFolders();
  await render();
  await act(async () => showTree("depot"));
  await arrow("Expand Assets");
  await arrow("Expand Main");
  navigation.locate.mockRejectedValueOnce(new Error("Ambiguous"));
  await arrow("Expand Sources");
  await act(async () => showTree("workspace"));
  expect(rows(nested.local)).toHaveLength(0);
  await act(async () => showTree("depot"));
  await arrow("Expand Widgets");
  await act(async () => showTree("workspace"));
  expect(rows(nested.local + "/view.ts")).toHaveLength(1);
});

it("drops late directory results after a collapse, refresh, client change or unmount", async () => {
  const { mapping } = mappedFolders();
  await render();
  for (const action of ["collapse", "refresh", "client", "unmount"]) {
    let finish!: () => void;
    navigation.locate.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(mapping); }));
    await arrow("Expand code");
    if (action === "collapse") await arrow("Collapse code");
    if (action === "refresh") {
      actions.epoch++;
      await render();
    }
    if (action === "client") {
      actions.connection = { ...actions.connection, client: "other-mapping-client" };
      await render();
    }
    if (action === "unmount") await restart();
    await act(async () => finish());
    await act(async () => showTree("depot"));
    expect(rows("//Assets/Main")).toHaveLength(0);
    await act(async () => showTree("workspace"));
    if (container.querySelector('[aria-label="Collapse code"]')) await arrow("Collapse code");
  }
});

it.each(["offline", "disconnected"] as const)("never locates while %s and ignores an earlier directory result", async state => {
  const { mapping } = mappedFolders();
  let finish!: () => void;
  navigation.locate.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(mapping); }));
  await render();
  await arrow("Expand code");
  navigation[state] = true;
  await render();
  navigation.locate.mockClear();
  await arrow("Expand ui");
  await clickFile("/workspace/code/ui/view.ts", { ctrlKey: true });
  await act(async () => revealFile("//Assets/Main/file.ts"));
  await act(async () => finish());
  await act(async () => showTree("depot"));
  expect(rows("//Assets/Main")).toHaveLength(0);
  await arrow("Expand Assets");
  await arrow("Collapse Assets");
  expect(navigation.locate).not.toHaveBeenCalled();
});

it("keeps both sibling expansions when their mappings finish in reverse order", async () => {
  const { mapping } = mappedFolders();
  actions.listDir.mockImplementation(async dir => dir ? [] : [entry("code", true), entry("tests", true)]);
  const other = { local: "/workspace/tests", depot: "//Assets/Main/Tests" };
  const listing = actions.listDepot.getMockImplementation()!;
  actions.listDepot.mockImplementation(async path => path === "//Assets/Main"
    ? [...await listing(path), { ...entry("Tests", true), path: other.depot }] : listing(path));
  let finish!: () => void;
  navigation.locate.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(mapping); }))
    .mockResolvedValueOnce(other);
  await render();
  await arrow("Expand code");
  await arrow("Expand tests");
  await act(async () => finish());
  await act(async () => showTree("depot"));
  expect(actions.listDepot).toHaveBeenCalledWith(mapping.depot);
  expect(actions.listDepot).toHaveBeenCalledWith(other.depot);
});

it("honors a newer collapse on the opposite side while mapping a child", async () => {
  const { nested } = mappedFolders();
  await render();
  await arrow("Expand code");
  let finish!: () => void;
  navigation.locate.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve(nested); }));
  await arrow("Expand ui");
  await act(async () => showTree("depot"));
  await arrow("Collapse Main");
  await act(async () => finish());
  expect(rows(nested.depot)).toHaveLength(0);
  await restart();
  await act(async () => showTree("depot"));
  expect(rows(nested.depot)).toHaveLength(0);
});

it("restores roots and descendants independently and reads only visible verified branches", async () => {
  actions.listDir.mockImplementation(async path => !path ? [entry("src", true)]
    : path === "src" ? [entry("src/sub", true)] : [entry("src/sub/main.ts")]);
  actions.listDepot.mockImplementation(async path => !path ? [{ ...entry("Repo", true), path: "//Repo" }]
    : [{ ...entry("file"), path: "//Repo/file" }]);
  await render();
  await arrow("Expand src");
  await arrow("Expand sub");
  await arrow("Collapse src");
  await arrow("Collapse workspace");
  await act(async () => showTree("depot"));
  await arrow("Expand Repo");
  actions.listDir.mockClear();
  actions.listDepot.mockClear();
  await restart();
  expect(rows("/workspace")[0].getAttribute("aria-expanded")).toBe("false");
  expect(actions.listDir).not.toHaveBeenCalled();
  expect(actions.listDepot).not.toHaveBeenCalled();
  await arrow("Expand workspace");
  expect(actions.listDir.mock.calls.map(([path]) => path)).toEqual([""]);
  await arrow("Expand src");
  expect(rows("/workspace/src/sub/main.ts")).toHaveLength(1);
  actions.listDir.mockClear();
  actions.listDir.mockResolvedValueOnce([entry("src")]);
  actions.epoch++;
  await render();
  expect(actions.listDir.mock.calls.map(([path]) => path)).toEqual([""]);
  expect(rows("/workspace/src/sub/main.ts")).toHaveLength(0);
  await act(async () => showTree("depot"));
  expect(rows("//Repo/file")).toHaveLength(1);
  await arrow("Collapse //");
  await restart();
  actions.listDepot.mockClear();
  await act(async () => showTree("depot"));
  expect(rows("//")[0].getAttribute("aria-expanded")).toBe("false");
  expect(actions.listDepot).not.toHaveBeenCalled();
  await arrow("Expand //");
  expect(rows("//Repo/file")).toHaveLength(1);
});

it("keeps a large expansion set intact, limits concurrent reads and drops stale refresh results", async () => {
  const dirs = Array.from({ length: 270 }, (_, index) => "src/d" + index);
  const storage = "p4rrot.expansion.v1.workspace.";
  await render();
  await arrow("Expand cache");
  const key = Object.keys(localStorage).find(key => key.startsWith(storage) && key.includes('"' + actions.connection.client + '"'))!;
  expect(key).toBeDefined();
  const saved = ["src", ...dirs].map(normalizeRepoPath);
  localStorage.setItem(key, JSON.stringify([...saved, "../foreign", "absent"]));
  const finish: (() => void)[] = [];
  actions.listDir.mockClear().mockImplementation(async path => {
    if (!path) return [entry("src", true)];
    if (path === "src") return dirs.map(dir => entry(dir, true));
    return new Promise<P4DirEntry[]>(resolve => finish.push(() => resolve([entry(path + "/late")])));
  });
  await restart();
  expect(finish.length).toBeGreaterThan(0);
  expect(finish.length).toBeLessThanOrEqual(4);
  expect(actions.listDir.mock.calls.map(([path]) => path)).toEqual(["", "src", ...dirs.slice(0, finish.length)]);
  await arrow("Collapse src");
  await arrow("Expand src");
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual(expect.arrayContaining(saved));
  actions.listDir.mockImplementation(async path => !path ? [entry("src", true)] :
    path === "src" ? [entry("src/d0", true)] : [entry("src/d0/current")]);
  actions.epoch++;
  await render();
  await act(async () => finish.forEach(resolve => resolve()));
  expect(rows("/workspace/src/d0/current")).toHaveLength(1);
  expect(rows("/workspace/src/d0/late")).toHaveLength(0);
});

it("keeps the depot selected when switching between pending changes and history", async () => {
  async function show(panel: string) {
    await act(async () => root.render(
      <TooltipProvider><P4TreeCacheProvider><P4Files><div>{panel}</div></P4Files></P4TreeCacheProvider></TooltipProvider>
    ));
  }
  await show("Pending");
  const depot = [...container.querySelectorAll("button")].find(button => button.textContent === "Depot")!;
  await act(async () => depot.click());
  await show("History");
  expect(container.textContent).toContain("History");
  expect(container.contains(depot)).toBe(true);
  expect(depot.getAttribute("aria-pressed")).toBe("true");
  expect(actions.listDepot).toHaveBeenCalledOnce();
});

function stack() {
  return container.querySelector<HTMLButtonElement>("[data-stack]");
}

async function clickFile(path: string, options: MouseEventInit = {}, type = "click") {
  const row = rows(path).at(-1)!;
  await act(async () => {
    row.focus();
    row.dispatchEvent(new MouseEvent(type, { bubbles: true, ...options }));
  });
}

async function diffShortcut() {
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "d", code: "KeyD", ctrlKey: true, bubbles: true, cancelable: true }));
  });
}

it("maps one Ctrl-click to both trees and ignores a late reveal after another selection", async () => {
  const local = "/workspace/output.tmp";
  const depot = "//depot/output.tmp";
  actions.listDepot.mockImplementation(async (dir: string) => dir
    ? [{ ...entry("output.tmp"), path: depot }] : [{ ...entry("depot", true), path: "//depot" }]);
  navigation.locate.mockResolvedValue({ local, depot });
  await render();
  await clickFile(local, { ctrlKey: true });
  expect(rows(local)[0].getAttribute("aria-pressed")).toBe("true");
  await act(async () => showTree("depot"));
  expect(rows(depot)[0].getAttribute("aria-pressed")).toBe("true");
  await act(async () => showTree("workspace"));
  expect(rows(local)[0].getAttribute("aria-pressed")).toBe("true");
  expect(navigation.locate).toHaveBeenCalledOnce();
  let resolve!: () => void;
  navigation.locate.mockImplementationOnce(() => new Promise(done => { resolve = () => done({ local, depot }); }));
  await act(async () => revealFile(local));
  await act(async () => showTree("depot"));
  await act(async () => resolve());
  expect(rows(depot)[0].getAttribute("aria-pressed")).toBe("true");
  await act(async () => showTree("workspace"));
  navigation.locate.mockImplementationOnce(() => new Promise(done => { resolve = () => done({ local, depot }); }));
  await act(async () => revealFile(depot));
  await clickFile("/workspace/cache");
  await act(async () => resolve());
  expect(rows(local)[0].getAttribute("aria-pressed")).toBe("false");
});

it("opens the selected tree file from Pending only on explicit Ctrl+D", async () => {
  function show(view: string) {
    root.render(<TooltipProvider><P4TreeCacheProvider>
      <P4Files>{view === "pending" ? <button>Pending</button> : null}</P4Files>
    </P4TreeCacheProvider></TooltipProvider>);
  }
  navigation.setView.mockImplementation(show);
  await act(async () => show("pending"));
  const path = "/workspace/output.tmp";
  await clickFile(path);
  expect(navigation.setView).not.toHaveBeenCalled();
  await diffShortcut();
  expect(navigation.setView).toHaveBeenCalledExactlyOnceWith("workspace");
  expect(JSON.parse(stack()!.dataset.stack!)).toEqual([{ kind: "opened", path }]);
});

it("opens files in the default app and leaves Ctrl+D for the built-in diff", async () => {
  const editor = vi.spyOn(gitApi, "openInEditor").mockResolvedValue(undefined);
  await render();
  const path = "/workspace/output.tmp";
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Hide preview"]')!.click());
  await clickFile(path, {}, "dblclick");
  expect(editor).toHaveBeenCalledExactlyOnceWith(path);
  expect(stack()).toBeNull();
  await clickFile(path);
  await diffShortcut();
  expect(document.getElementById("p4-file-main")!.hidden).toBe(false);
  expect(JSON.parse(stack()!.dataset.stack!)).toEqual([{ kind: "opened", path }]);
  await act(async () => stack()!.click());
  expect(container.querySelector("[data-file-view]")).not.toBeNull();
  await clickFile(path);
  await diffShortcut();
  expect(stack()).not.toBeNull();
  await act(async () => showTree("depot", "//depot/app.ts"));
  expect(stack()).toBeNull();
  expect(container.querySelector('[data-file-history="//depot/app.ts"]')).not.toBeNull();
});

it("diffs toggled and ranged files, skipping directories and clearing targets on navigation", async () => {
  const paths = ["a", "b", "c"].map(name => "/workspace/" + name);
  actions.listDir.mockResolvedValue([entry("a"), entry("dir", true), entry("b"), entry("c")]);
  await render();
  await clickFile(paths[0]);
  await clickFile(paths[2], { shiftKey: true });
  await diffShortcut();
  expect(JSON.parse(stack()!.dataset.stack!)).toEqual(paths.map(path => ({ kind: "opened", path })));
  await clickFile(paths[1], { ctrlKey: true });
  expect(stack()).toBeNull();
  expect(rows(paths[1])[0].getAttribute("aria-pressed")).toBe("false");
  await diffShortcut();
  expect(JSON.parse(stack()!.dataset.stack!)).toEqual([paths[0], paths[2]].map(path => ({ kind: "opened", path })));
  await clickFile("/workspace/dir");
  await diffShortcut();
  expect(stack()).toBeNull();
  await act(async () => requestWorkspaceAction("checkout"));
  expect(actions.fileAction).not.toHaveBeenCalled();
});

it("includes unopened subfolders but excludes sibling folders and shelves in folder diffs", async () => {
  await render();
  await clickFile("/workspace/cache");
  await diffShortcut();
  expect(JSON.parse(stack()!.dataset.stack!)).toEqual([{ kind: "opened", path: "/workspace/cache/deep/file.txt" }]);
});

it("discards the stack on leaving Workspace and the selection on changing connections", async () => {
  await render();
  await clickFile("/workspace/output.tmp");
  await diffShortcut();
  expect(stack()).not.toBeNull();
  await act(async () => root.render(
    <TooltipProvider><P4TreeCacheProvider><P4Files><button>Pending</button></P4Files></P4TreeCacheProvider></TooltipProvider>
  ));
  await render();
  expect(stack()).toBeNull();
  await clickFile("/workspace/output.tmp");
  await diffShortcut();
  expect(stack()).not.toBeNull();
  actions.connection = { ...actions.connection, client: "another-client" };
  await render();
  await diffShortcut();
  expect(stack()).toBeNull();
  expect(container.querySelector("[data-file-view]")).toBeNull();
});

it("aborts only superseded Depot reads and ignores late hits after selecting another file", async () => {
  vi.useFakeTimers();
  let finish!: (result: P4FileSearch) => void;
  const path = "//depot/new.ts";
  navigation.searchDepot.mockReturnValueOnce(new Promise<P4FileSearch>(resolve => { finish = resolve; })).mockResolvedValueOnce({
    hits: [{ ...entry("new.ts"), path }], scope: "", truncated: false,
  });
  await render();
  await act(async () => showTree("depot"));
  const { type } = await treeSearch();
  await type("old");
  await act(async () => { await vi.advanceTimersByTimeAsync(450); });
  const first = navigation.searchDepot.mock.calls[0][2] as AbortSignal;
  await type("old ");
  expect(actions.cancel).not.toHaveBeenCalled();
  expect(first.aborted).toBe(false);
  await type("new");
  expect(first.aborted).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(450); });
  const second = navigation.searchDepot.mock.calls[1][2] as AbortSignal;
  await act(async () => rows(path)[0].click());
  await act(async () => finish({ hits: [{ ...entry("old.ts"), path: "//depot/old.ts" }], scope: "", truncated: false }));
  expect(rows(path)[0].getAttribute("aria-pressed")).toBe("true");
  expect(rows("//depot/old.ts")).toHaveLength(0);
  expect(second.aborted).toBe(false);
  expect(actions.cancel).not.toHaveBeenCalled();
});

it("stops Depot reads on refresh, connection change, leaving Depot and unmount", async () => {
  vi.useFakeTimers();
  navigation.searchDepot.mockImplementation(() => new Promise(() => {}));
  await render();
  await act(async () => showTree("depot"));
  await (await treeSearch()).type("file");
  async function activeRead() {
    await act(async () => { await vi.advanceTimersByTimeAsync(450); });
    const signal = navigation.searchDepot.mock.calls.at(-1)![2] as AbortSignal;
    expect(signal.aborted).toBe(false);
    return signal;
  }
  const first = await activeRead();
  actions.epoch++;
  await render();
  expect(first.aborted).toBe(true);
  const refreshed = await activeRead();
  actions.connection = { ...actions.connection, client: "other" };
  await render();
  expect(refreshed.aborted).toBe(true);
  const switched = await activeRead();
  await act(async () => showTree("workspace"));
  expect(switched.aborted).toBe(true);
  await act(async () => showTree("depot"));
  await (await treeSearch()).type("file");
  const last = await activeRead();
  await render(false);
  expect(last.aborted).toBe(true);
  expect(actions.cancel).not.toHaveBeenCalled();
});

it("routes Ctrl+D to filtered Depot files and discards the stack when the search changes", async () => {
  vi.useFakeTimers();
  const path = "//depot/main.ts";
  navigation.searchDepot.mockResolvedValue({ hits: [{ ...entry("main.ts"), path }], scope: "", truncated: false });
  await render();
  await act(async () => showTree("depot"));
  await (await treeSearch()).type("main");
  await act(async () => vi.advanceTimersByTimeAsync(500));
  await clickFile(path);
  await diffShortcut();
  expect(JSON.parse(stack()!.dataset.stack!)).toEqual([{ kind: "opened", path }]);
  await (await treeSearch()).type("");
  expect(stack()).toBeNull();
});

it("checks out only the selected file and ignores checkout without a selection", async () => {
  await render();
  await act(async () => requestWorkspaceAction("checkout"));
  expect(actions.fileAction).not.toHaveBeenCalled();
  await act(async () => rows("/workspace/output.tmp")[0].click());
  await act(async () => requestWorkspaceAction("checkout"));
  expect(actions.fileAction).toHaveBeenCalledExactlyOnceWith("edit", ["/workspace/output.tmp"]);
});

it("excludes recursive delete from the workspace root menu", async () => {
  await render();
  await act(async () => rows("/workspace")[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles:true, button:2 })));
  const menu = document.querySelector('[role="menu"]');
  expect(menu).not.toBeNull();
  expect(menu?.textContent).not.toContain("Mark for delete");
  expect(actions.fileAction).not.toHaveBeenCalled();
});

it("requires confirmation for the recursive path and cancels without deleting", async () => {
  await render();
  async function mark(path: string) {
    await act(async () => rows(path)[0].dispatchEvent(new MouseEvent("contextmenu", { bubbles:true, button:2 })));
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent === "Mark for delete")!;
    await act(async () => item.click());
  }
  const dialogButton = (label: string) => [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')].find(el => el.textContent === label)!;
  await mark("/workspace/cache");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("/workspace/cache/...");
  await act(async () => dialogButton("Cancel").click());
  expect(actions.fileAction).not.toHaveBeenCalled();
  await mark("/workspace/cache");
  await act(async () => dialogButton("Mark for delete").click());
  expect(actions.fileAction).toHaveBeenCalledWith("delete", ["/workspace/cache/..."]);
  await mark("/workspace/output.tmp");
  expect(actions.fileAction).toHaveBeenLastCalledWith("delete", ["/workspace/output.tmp"]);
});

it("forwards structured other-open and other-lock flags into the file tree", async () => {
  actions.listDir.mockResolvedValue([entry("open.txt"), entry("locked.txt")]);
  actions.status.mockResolvedValue([
    { path: "/workspace/open.txt", status: "other", detail: "Opened by alice", otherOpen: true },
    { path: "/workspace/locked.txt", status: "other", detail: "Locked by bob", otherLock: true },
  ]);
  await render();
  const openRow = rows("/workspace/open.txt")[0];
  const lockedRow = rows("/workspace/locked.txt")[0];
  expect(openRow.querySelector('[aria-label="Opened by another user"]')).not.toBeNull();
  expect(openRow.querySelector('[aria-label="Locked by another user"]')).toBeNull();
  expect(lockedRow.querySelector('[aria-label="Locked by another user"]')).not.toBeNull();
  expect(lockedRow.querySelector('[aria-label="Opened by another user"]')).toBeNull();
});

it("shows only missing mapped heads on request and keeps a local selection without syncing", async () => {
  const editor = vi.spyOn(gitApi, "openInEditor").mockResolvedValue(undefined);
  const absent = "/workspace/never.txt";
  actions.listDir.mockResolvedValue([entry("current.txt")]);
  actions.status.mockResolvedValue([
    { path: absent, mappedHead: true, status: "stale", haveRev: 0, headRev: 3 },
    { path: "/workspace/gone.txt", mappedHead: true, status: "current", haveRev: 2, headRev: 2 },
    { path: "/workspace/excluded.txt", mappedHead: false, status: "stale" },
    { path: "/workspace/current.txt", mappedHead: true, status: "stale", haveRev: 1, headRev: 2, stale: true },
  ]);
  await render();
  expect(rows(absent)).toHaveLength(0);
  await clickFile("/workspace/current.txt");
  const toggle = container.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
  await act(async () => toggle.click());
  expect(container.querySelector("[data-file-view]")?.getAttribute("data-file-view")).toBe("/workspace/current.txt");
  expect(rows("/workspace/current.txt")[0].textContent).toContain("Outdated");
  expect(rows(absent)[0].textContent).toContain("Not synced");
  expect(rows("/workspace/gone.txt")[0].textContent).toContain("Missing locally");
  expect(rows("/workspace/excluded.txt")).toHaveLength(0);
  await clickFile(absent);
  await clickFile(absent, {}, "dblclick");
  expect(editor).not.toHaveBeenCalled();
  expect(navigation.sync).not.toHaveBeenCalled();
  expect(container.querySelector("[data-file-history]")?.getAttribute("data-file-history")).toBe(absent);
  await act(async () => toggle.click());
  expect(rows(absent)).toHaveLength(0);
});

it("marks incomplete search results and distinguishes generated folders from inaccessible paths", async () => {
  vi.useFakeTimers();
  actions.search.mockResolvedValue({ hits: [entry("notes.txt")], generated: 2, skipped: 1, truncated: true, scope: "" });
  await render();
  const { type } = await treeSearch();
  await type("notes");
  await act(async () => vi.advanceTimersByTimeAsync(150));
  expect(container.textContent).toContain("Incomplete results");
  expect(container.textContent).toContain("2 generated folders");
  expect(container.textContent).toContain("inaccessible paths");
  expect(rows("/workspace/notes.txt")).toHaveLength(1);
});
