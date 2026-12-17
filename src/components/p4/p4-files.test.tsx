// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { P4TreeCacheProvider } from "./p4-tree-cache";
import { P4Files } from "./p4-files";
import { TooltipProvider } from "@/components/ui/tooltip";
import { requestWorkspaceAction, showTree } from "@/lib/p4-navigation";
import { defaultPrefs } from "@/lib/prefs";
import { setLanguagePreference } from "@/i18n";
import type { P4DirEntry, P4EntryStatus, P4FileSearch } from "@/types/p4";

const actions=vi.hoisted(()=>({fileAction:vi.fn(),listDir:vi.fn(),listDepot:vi.fn(),status:vi.fn(),search:vi.fn(),closeSearch:vi.fn(),cancel:vi.fn(),reconcile:vi.fn(),openClean:vi.fn(),epoch:0,connection:{root:"/workspace",port:"server:1666",user:"alice",client:"client",stream:""}}));
const prefs = { ...defaultPrefs, panelLayouts: { ...defaultPrefs.panelLayouts, p4Files: { "p4-tree": 32, "p4-file-main": 68 } } };
const updatePanelLayout = vi.fn();
vi.mock("@/state/workspace-context", () => ({
  useWorkspaceSelect: (select: (state: object) => unknown) => select({ prefs }),
  useWorkspacePick: () => ({ updatePanelLayout }),
}));
vi.mock("@/state/p4-context",()=>({useP4Pick:()=>({setView:vi.fn(),connection:actions.connection,fileAction:actions.fileAction,listDir:actions.listDir,listDepot:actions.listDepot,reconcile:actions.reconcile,openClean:actions.openClean,filesEpoch:actions.epoch,busy:false})}));
vi.mock("@/lib/p4",async importOriginal=>({...await importOriginal<typeof import("@/lib/p4")>(),p4Api:{listingStatus:actions.status,openWorkspaceSearch:async()=>({page:actions.search,close:actions.closeSearch}),cancelDepotSearch:actions.cancel}}));
vi.mock("@/components/p4/p4-file-history",()=>({P4FileHistory:({path}:{path:string})=><div data-file-history={path}/> }));
vi.mock("@/components/p4/p4-file-view",()=>({P4FileView:({path}:{path:string})=><div data-file-view={path}/> }));
vi.mock("@/components/p4/p4-directory-history",()=>({P4DirectoryHistory:({path}:{path:string})=><div data-directory-history={path}/> }));
let root:Root,container:HTMLDivElement,sequence=0;
function entry(name:string,dir=false,ignored=false):P4DirEntry {return {name:name.split("/").at(-1)!,path:`/workspace/${name}`,dir,ignored,status:"",detail:""};}
function rows(path:string) {return [...container.querySelectorAll<HTMLButtonElement>('button[data-tree-path]')].filter(row=>row.dataset.treePath===path);}
async function render(visible = true) {await act(async()=>root.render(<TooltipProvider><P4TreeCacheProvider>{visible && <P4Files/>}</P4TreeCacheProvider></TooltipProvider>));}
beforeEach(()=>{
  prefs.p4TreeOrder = defaultPrefs.p4TreeOrder;
  vi.stubGlobal("ResizeObserver",class {observe(){} unobserve(){} disconnect(){}});
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});setLanguagePreference("en");vi.resetAllMocks();actions.epoch=0;actions.connection={...actions.connection,root:"/workspace",client:`client-${++sequence}`};
  actions.listDir.mockImplementation(async (relative:string)=>relative ? [entry(`${relative}/child.txt`)] : [entry("cache",true,true),entry("output.tmp",false,true)]);actions.status.mockResolvedValue([]);actions.cancel.mockResolvedValue(undefined);
  actions.listDepot.mockResolvedValue([]);
  actions.closeSearch.mockResolvedValue(undefined);
  container=document.createElement("div");document.body.append(container);root=createRoot(container);
});
afterEach(async()=>{await act(async()=>root.unmount());container.remove();vi.useRealTimers();vi.restoreAllMocks();});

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
  expect(rows(path)[0].textContent).toContain("#8/8");
  await act(async () => finish([{ ...status, status: "stale", haveRev: 3 }]));
  expect(rows(path)[0].textContent).toContain("#8/8");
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
  expect(rows("//depot/A")[0].textContent).toContain("#?/7");
  expect(rows("//depot/a")[0].textContent).toContain("#–/7");
  expect(rows("//depot/a")[0].querySelector('[aria-label="Not synced"]')).not.toBeNull();
});

it("keeps concurrent edit and stale states in search, then refreshes the active query", async () => {
  vi.useFakeTimers();
  const hit = { ...entry("cache/result.ts"), status: "stale", openedForEdit: true, haveRev: 3, headRev: 8 };
  actions.search.mockResolvedValueOnce({ hits: [hit], truncated: false, scope: "" })
    .mockResolvedValueOnce({ hits: [{ ...hit, status: "edit", haveRev: 8 }], truncated: false, scope: "" });
  await render();
  const input = container.querySelector<HTMLInputElement>('input[placeholder="Filter files"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "result");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => vi.advanceTimersByTimeAsync(250));
  const row = () => rows(hit.path).at(-1)!;
  expect(row().textContent).toContain("#3/8");
  expect(row().querySelector('[aria-label="Not latest"]')).not.toBeNull();
  expect(row().querySelector('[aria-label="Checked out for edit"]')).not.toBeNull();
  actions.epoch++;
  await render();
  await act(async () => vi.advanceTimersByTimeAsync(250));
  expect(row().textContent).toContain("#8/8");
  expect(row().querySelectorAll('[aria-label="Checked out for edit"]')).toHaveLength(1);
  expect(row().querySelector(".text-status-edit")).not.toBeNull();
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
  await act(async()=>finish([{path:"/workspace/tracked.tmp",status:"current",detail:"Up to date"}]));
  expect(rows("/workspace/tracked.tmp")[0].classList.contains("text-muted-foreground")).toBe(false);
  expect(rows("/workspace/added.tmp")[0].classList.contains("text-muted-foreground")).toBe(true);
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
  await render();const input=container.querySelector<HTMLInputElement>('input[placeholder="Filter files"]')!;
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
  const input = container.querySelector<HTMLInputElement>('input[placeholder="Filter files"]')!;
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

it("shows a selectable depot root above every depot and limits its menu to history", async () => {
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
  expect([...document.querySelectorAll('[role="menuitem"]')].map(item => item.textContent)).toEqual(["History"]);
});

it("keeps filtered matches below the workspace root", async () => {
  vi.useFakeTimers();
  actions.search.mockResolvedValue({ hits: [entry("cache", true), entry("cache/output.tmp")], truncated: false, scope: "" });
  await render();
  const input = container.querySelector<HTMLInputElement>('input[placeholder="Filter files"]')!;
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

it("restores expanded folders only for the same session connection", async () => {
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
