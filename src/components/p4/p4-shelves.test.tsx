// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { P4Submitted } from "./p4-submitted";
import { P4TreeCacheProvider } from "./p4-tree-cache";
vi.mock("@/state/use-panel-group-layout", () => ({ usePanelGroupLayout: () => ({}) }));
import { P4Shelves } from "./p4-shelves";
import { P4Pending } from "./p4-pending";
import { PendingRestoreShelfDialog, RestoreShelfDialog } from "./p4-restore-shelf-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguagePreference } from "@/i18n";
import { onShowTree } from "@/lib/p4-navigation";
import { invalidateJobs, submittedJobs } from "@/lib/p4-job-cache";
import { p4Api } from "@/lib/p4";
import type { P4Changelist } from "@/types/p4";

const calls = vi.hoisted(() => ({revisionDiff:vi.fn(),listShelves:vi.fn(),shelfDetail:vi.fn(),shelfDiff:vi.fn(),listUsers:vi.fn(),listClients:vi.fn(),previewUnshelve:vi.fn(),restoreShelf:vi.fn(),placeFiles:vi.fn(),selectFile:vi.fn(),setView:vi.fn(),closed:vi.fn()}));
vi.mock("@/state/p4-context", () => {
  const model = () => ({...calls,...submittedModel,connection,selectedChange:"default",busy:false,
    pending:[{...shelf,id:"default",shelved:false,files:[]},{...shelf,files:[]}],pendingShelves:{[shelf.id]:{status:"ready",detail:shelf}}});
  return {useP4:model, useP4Pick:model};
});
vi.mock("@/state/workspace-context", () => ({useWorkspaceSelect: () => ({}), useWorkspacePick:() => ({p4PendingExpanded:{"/workspace":["change:120","shelf:120"]}})}));
vi.mock("@/components/p4/p4-diff", () => ({P4Diff:({loading,error,onRetry}:{loading:boolean;error?:string;onRetry?:()=>void}) =>
  loading ? <div>Reading diff</div> : error ? <button onClick={onRetry}>{error}</button> : <div>Diff</div>}));
vi.mock("@/components/p4/p4-stream-work", () => ({P4StreamDiffDialog:() => null}));
vi.mock("@/components/ui/resizable", () => ({
  ResizablePanelGroup: ({children}: {children: ReactNode}) => <div>{children}</div>,
  ResizablePanel: ({children, id, hidden}: {children: ReactNode; id: string; hidden?: boolean}) => <div id={id} hidden={hidden}>{children}</div>,
  ResizableHandle: () => null,
}));
vi.mock("@/components/p4/p4-filter-menu", () => ({withCurrent:(options:string[],current:string) => [...new Set([...options,current])],P4FilterMenu:({label,value,onChange}:{label:string;value:string;onChange:(value:string)=>void}) => <select aria-label={label} value={value} onChange={event => onChange(event.target.value)}><option value="">All</option><option value="alice">alice</option><option value="main">main</option></select>}));
vi.mock("@/components/p4/p4-change-select", () => ({P4ChangeSelect:({value,onChange,disabled}:{value:string;onChange:(value:string)=>void;disabled:boolean}) => <select aria-label="Pending changelist" value={value} disabled={disabled} onChange={event => onChange(event.target.value)}><option value="default">default</option><option value="121">121</option></select>}));

const shelf: P4Changelist = {status:"pending",shelved:true,id:"120",description:"Improve settings\n\nKeep configuration together.",user:"alice",client:"main",time:0,files:["//depot/app.ts","//depot/theme.ts"].map(depotPath => ({depotPath,localPath:"",action:"edit",rev:"1",shelved:true,binary:false,status:"edit",detail:""}))};
const preview = {fingerprint:"reviewed",output:"2 files to unshelve",target:"/workspace"};
let root:Root, container:HTMLDivElement;
async function render(modal=false) { await act(async () => root.render(<TooltipProvider>{modal ? <RestoreShelfDialog detail={shelf} onClose={calls.closed} /> : <P4Shelves />}</TooltipProvider>)); }
function button(label:string) {const result=[...document.querySelectorAll('button')].find(node => node.textContent?.trim() === label);expect(result,`Missing button: ${label}`).toBeDefined();return result!;}
async function click(label:string) {await act(async () => button(label).click());}
async function field(selector:string,value:string,select=false) {
  const node=document.querySelector(selector)!;
  await act(async () => {Object.getOwnPropertyDescriptor(select ? HTMLSelectElement.prototype : HTMLInputElement.prototype,"value")!.set!.call(node,value);node.dispatchEvent(new Event(select ? "change" : "input",{bubbles:true}));});
}
async function toggle(path:string) {await act(async () => (document.querySelector(`[role="checkbox"][aria-label="${path}"]`) as HTMLButtonElement).click());}
beforeEach(() => {
  localStorage.clear();
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});setLanguagePreference("en");vi.resetAllMocks();
  vi.spyOn(p4Api, "submittedJobs").mockResolvedValue({ jobs: [], more: false });
  calls.listShelves.mockResolvedValue({changes:[shelf],hasMore:false,scannedThrough:null});calls.shelfDetail.mockResolvedValue(shelf);calls.shelfDiff.mockResolvedValue(null);calls.listUsers.mockResolvedValue(["alice"]);calls.listClients.mockResolvedValue(["main"]);calls.previewUnshelve.mockResolvedValue(preview);calls.restoreShelf.mockResolvedValue(undefined);
  container=document.createElement("div");document.body.append(container);root=createRoot(container);
});
afterEach(async () => {await act(async () => root.unmount());container.remove();vi.restoreAllMocks();});

it("retries failed shelf lists and diffs and invalidates the same shelf on reselection", async () => {
  calls.listShelves.mockRejectedValueOnce(new Error("List failed"));
  calls.shelfDiff.mockRejectedValueOnce(new Error("Read failed"));
  await render();
  expect(container.textContent).not.toContain("No shelves found");
  await click("Retry");
  const select = () => act(async () => container.querySelector<HTMLButtonElement>("button[aria-pressed]")!.click());
  await select();
  await click("Read failed");
  expect(calls.shelfDiff).toHaveBeenCalledTimes(2);
  calls.shelfDiff.mockReturnValueOnce(new Promise(() => {}));
  await select();
  expect(container.textContent).toContain("Reading diff");
});

let connection = {root:"/workspace",port:"example:1666",user:"alice",client:"main",stream:"//project/dev"};
const submittedModel = {
  submitted: [shelf], selectedSubmitted: shelf.id, submittedDetail: shelf,
  submittedUser: "", submittedClient: "", submittedHasMore: false, submittedLoading: false,
  loadSubmitted: vi.fn(), selectSubmitted: vi.fn(), setSubmittedFilter: vi.fn(), searchSubmitted: vi.fn(),
};

it("restores remote pages and an explicit diff only on the same connection", async () => {
  const visit = (visible: boolean) => act(async () => root.render(
    <TooltipProvider><P4TreeCacheProvider>{visible && <P4Submitted />}</P4TreeCacheProvider></TooltipProvider>
  ));
  calls.revisionDiff.mockResolvedValue(null);
  submittedModel.searchSubmitted
    .mockResolvedValueOnce({changes:[{...shelf,id:"90",description:"Remote first"}],hasMore:true,scannedThrough:80})
    .mockResolvedValueOnce({changes:[{...shelf,id:"70",description:"Remote second"}],hasMore:false,scannedThrough:60});
  vi.useFakeTimers();
  try {
    await visit(true);
    await field("input", "Remote");
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(container.textContent).toContain("Remote second");
    expect(calls.revisionDiff).not.toHaveBeenCalled();
    await click("theme.ts#1");
    await visit(false);
    await visit(true);
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(container.querySelector("input")?.value).toBe("Remote");
    expect(container.textContent).toContain("Remote first");
    expect(container.textContent).toContain("Remote second");
    expect(submittedModel.searchSubmitted).toHaveBeenCalledTimes(2);
    expect(submittedModel.loadSubmitted).toHaveBeenCalledTimes(1);
    expect(calls.revisionDiff).toHaveBeenCalledTimes(1);
    expect(calls.revisionDiff).toHaveBeenLastCalledWith("//depot/theme.ts", "1");
    await visit(false);
    connection = { ...connection };
    await visit(true);
    expect(container.querySelector("input")?.value).toBe("");
    expect(calls.revisionDiff).toHaveBeenCalledTimes(1);
    expect(button("Overview").getAttribute("aria-pressed")).toBe("true");
  } finally { vi.useRealTimers(); }
});

it("retries failed submitted lists and descriptions", async () => {
  const history = {
    submitted: [], selectedSubmitted: null, submittedDetail: null, submittedError: "List failed",
    submittedUser: "", submittedClient: "", submittedHasMore: false, submittedLoading: false,
    loadSubmitted: vi.fn(), selectSubmitted: vi.fn(), setSubmittedFilter: vi.fn(), searchSubmitted: vi.fn(),
  };
  await act(async () => root.render(<TooltipProvider><P4Submitted history={history} /></TooltipProvider>));
  await click("Retry");
  expect(history.loadSubmitted).toHaveBeenCalledWith(false);
  await act(async () => root.render(<TooltipProvider><P4Submitted history={{...history, submitted:[shelf],
    selectedSubmitted:shelf.id, submittedError:null, submittedDetailError:"Describe failed"}} /></TooltipProvider>));
  await click("Retry");
  expect(history.selectSubmitted).toHaveBeenCalledWith(shelf.id);
});

it("shows the submitted message and Perforce jobs before a diff and keeps the file list in place", async () => {
  vi.mocked(p4Api.submittedJobs).mockRejectedValueOnce(new Error("Unavailable")).mockResolvedValue({
    jobs: [{ id: "issue-12", status: "verified", description: "Restore theme\nAdditional details" }], more: false,
  });
  calls.revisionDiff.mockResolvedValue(null);
  await act(async () => root.render(<TooltipProvider><P4Submitted /></TooltipProvider>));
  expect(p4Api.submittedJobs).toHaveBeenCalledWith(connection, shelf.id);
  expect(container.textContent).toContain("Keep configuration together.");
  expect(container.textContent).toContain("Could not load linked jobs.");
  await click("Retry");
  expect(container.textContent).toContain("issue-12");
  expect(container.textContent).toContain("Restore theme");
  expect(container.textContent).toContain("verified");
  expect(container.textContent).not.toContain("Additional details");
  expect(calls.revisionDiff).not.toHaveBeenCalled();
  const files = container.querySelector<HTMLElement>('[aria-label="Changed files"]')!;
  files.scrollTop = 80;
  await click("theme.ts#1");
  expect(calls.revisionDiff).toHaveBeenCalledExactlyOnceWith("//depot/theme.ts", "1");
  expect(button("theme.ts#1").getAttribute("aria-current")).toBe("true");
  await click("Overview");
  expect(container.querySelector('[aria-label="Changed files"]')).toBe(files);
  expect(files.scrollTop).toBe(80);
  expect(files.querySelector("[aria-current]")).toBeNull();
  expect(container.textContent).toContain("Restore theme");
});

it("scrolls through a large change without loading a diff or resetting the viewport on selection", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  try {
    const files = Array.from({ length: 1500 }, (_, index) => ({ ...shelf.files[0], depotPath: `//depot/file-${index}.ts` }));
    const detail = { ...shelf, status: "submitted", files };
    calls.revisionDiff.mockResolvedValue(null);
    await act(async () => root.render(<TooltipProvider><P4Submitted history={{ ...submittedModel, submittedDetail: detail }} /></TooltipProvider>));
    const list = container.querySelector<HTMLElement>('[aria-label="Changed files"]')!;
    expect(list.querySelectorAll("button").length).toBeLessThan(100);
    expect(list.textContent).not.toContain("file-1499.ts");
    const height = list.querySelector("button")!.getBoundingClientRect().height || parseFloat(list.querySelector("button")!.style.height);
    list.scrollTop = height * 1490;
    await act(async () => { list.dispatchEvent(new Event("scroll")); });
    expect(calls.revisionDiff).not.toHaveBeenCalled();
    await click("file-1499.ts#1");
    expect(calls.revisionDiff).toHaveBeenCalledExactlyOnceWith("//depot/file-1499.ts", "1");
    expect(list.scrollTop).toBe(height * 1490);
    expect(list.querySelector("[aria-current]")?.textContent).toBe("file-1499.ts#1");
  } finally { vi.unstubAllGlobals(); }
});

it("ignores older jobs, descriptions and diffs when two changes share the same file revision", async () => {
  const next = { ...shelf, id: "121", description: "New change" };
  const show = (selected: P4Changelist, detail = selected) => act(async () => root.render(
    <TooltipProvider><P4Submitted layout="stacked" history={{ ...submittedModel, submitted: [shelf, next],
      selectedSubmitted: selected.id, submittedDetail: detail }} /></TooltipProvider>,
  ));
  let failJobs!: (reason: Error) => void;
  let failDiff!: (reason: Error) => void;
  vi.mocked(p4Api.submittedJobs).mockReturnValueOnce(new Promise((_, reject) => { failJobs = reject; }));
  calls.revisionDiff.mockReturnValueOnce(new Promise((_, reject) => { failDiff = reject; })).mockResolvedValue(null);
  await show(shelf);
  await show(next, shelf);
  await act(async () => failJobs(new Error("Stale jobs")));
  expect(container.querySelector("h2")?.textContent).toBe(next.description);
  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(container.textContent).not.toContain("app.ts");
  await show(next);
  await click("app.ts#1");
  await show(shelf);
  expect(button("Overview").getAttribute("aria-pressed")).toBe("true");
  expect(calls.revisionDiff).toHaveBeenCalledTimes(1);
  await click("app.ts#1");
  await act(async () => failDiff(new Error("Stale diff")));
  expect(calls.revisionDiff).toHaveBeenCalledTimes(2);
  expect(container.textContent).not.toContain("Stale diff");
  expect(container.querySelector("#p4-submitted-diff")?.textContent).toBe("Diff");
});

it("retries a failed submitted revision for the same file", async () => {
  calls.revisionDiff.mockRejectedValueOnce(new Error("Revision failed")).mockResolvedValueOnce(null);
  await act(async () => root.render(<TooltipProvider><P4Submitted history={{
    submitted: [shelf], selectedSubmitted: shelf.id, submittedDetail: shelf,
    submittedUser: "", submittedClient: "", submittedHasMore: false, submittedLoading: false,
    loadSubmitted: vi.fn(), selectSubmitted: vi.fn(), setSubmittedFilter: vi.fn(), searchSubmitted: vi.fn(),
  }} /></TooltipProvider>));
  await click("app.ts#1");
  await click("Revision failed");
  expect(calls.revisionDiff).toHaveBeenCalledTimes(2);
  expect(calls.revisionDiff).toHaveBeenLastCalledWith("//depot/app.ts", "1");
  expect(container.textContent).not.toContain("Revision failed");
});

it("keeps Change, User and Description aligned and remembers independent column widths", async () => {
  const history = () => act(async () => root.render(<TooltipProvider><P4Submitted history={submittedModel} /></TooltipProvider>));
  function columns() {
    const handle = container.querySelector<HTMLElement>('[aria-label="Resize User column"]')!;
    const header = handle.parentElement!.parentElement!;
    const row = [...container.querySelectorAll("button")].find(node => node.textContent?.includes("Improve settings"))!;
    expect(header.textContent).toMatch(/^ChangeUserDescription/);
    expect(header.style.gridTemplateColumns).toBeTruthy();
    expect(row.style.gridTemplateColumns).toBe(header.style.gridTemplateColumns);
    expect(row.textContent!.indexOf(shelf.user)).toBeLessThan(row.textContent!.indexOf("Improve settings"));
    return { handle, table: header.parentElement! };
  }
  await history();
  const { handle, table } = columns();
  await act(async () => { handle.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true })); });
  expect(table.style.getPropertyValue("--user-width")).toBe("40px");
  await render();
  expect(columns().table.style.getPropertyValue("--user-width")).toBe("");
  await history();
  expect(columns().table.style.getPropertyValue("--user-width")).toBe("40px");
});

it("renders submitted authors without a Git workspace", async () => {
  const change = { ...shelf, status: "submitted" as const, shelved: false, files: [] };
  await act(async () => root.render(<TooltipProvider><P4Submitted history={{
    submitted: [change], selectedSubmitted: change.id, submittedDetail: change,
    submittedUser: "", submittedClient: "", submittedHasMore: false, submittedLoading: false,
    loadSubmitted: vi.fn(), selectSubmitted: vi.fn(), setSubmittedFilter: vi.fn(), searchSubmitted: vi.fn(),
  }} /></TooltipProvider>));
  const row = [...container.querySelectorAll("button")].find(node => node.textContent?.includes("Improve settings"));
  expect(row?.textContent).toContain(change.user);
});

it("renders team shelf authors without a Git workspace", async () => {
  await render();
  const row = [...container.querySelectorAll("button")].find(node => node.textContent?.includes("Improve settings"));
  expect(row?.textContent).toContain(shelf.user);
});

async function togglePreview(id: string, hide: boolean) {
  const control = container.querySelector<HTMLButtonElement>(`button[aria-controls="${id}"]`)!;
  expect(control.getAttribute("aria-label")).toBe(hide ? "Hide preview" : "Show preview");
  const panel = document.getElementById(id)!;
  await act(async () => control.click());
  expect(document.getElementById(id)).toBe(panel);
  expect(panel.hidden).toBe(hide);
  expect(control.getAttribute("aria-expanded")).toBe(String(!hide));
}

it("defers hidden History selection until the preview reopens and leaves stacked history visible", async () => {
  const next = { ...shelf, id: "121", description: "Second change" };
  const history = { ...submittedModel, selectedSubmitted: null, submittedDetail: null };
  const show = (submitted: P4Changelist[], stacked = false) => act(async () => root.render(
    <TooltipProvider><P4Submitted layout={stacked ? "stacked" : "columns"} history={{ ...history, submitted }} /></TooltipProvider>
  ));
  await show([]);
  await togglePreview("p4-submitted-main", true);
  await act(async () => root.render(null));
  await show([shelf, next]);
  expect(document.getElementById("p4-submitted-main")!.hidden).toBe(true);
  const row = [...container.querySelectorAll("button")].find(node => node.textContent?.includes(next.description))!;
  await act(async () => row.click());
  expect(row.getAttribute("aria-current")).toBe("true");
  expect(history.selectSubmitted).not.toHaveBeenCalled();
  expect(p4Api.submittedJobs).not.toHaveBeenCalled();
  await togglePreview("p4-submitted-main", false);
  expect(history.selectSubmitted).toHaveBeenCalledExactlyOnceWith(next.id);
  await togglePreview("p4-submitted-main", true);
  await show([], true);
  expect(document.getElementById("p4-submitted-main")!.hidden).toBe(false);
  expect(container.querySelector('[aria-controls="p4-submitted-main"]')).toBeNull();
});

it("restores the History file and loaded diff without rereading it", async () => {
  calls.revisionDiff.mockResolvedValue(null);
  await act(async () => root.render(<TooltipProvider><P4Submitted /></TooltipProvider>));
  await click("theme.ts#1");
  await togglePreview("p4-submitted-main", true);
  await togglePreview("p4-submitted-main", false);
  expect(button("theme.ts#1").getAttribute("aria-current")).toBe("true");
  expect(calls.revisionDiff).toHaveBeenCalledExactlyOnceWith("//depot/theme.ts", "1");
  expect(submittedModel.loadSubmitted).toHaveBeenCalledOnce();
});

it("defers Team Shelves reads from an empty selection and preserves the selected file", async () => {
  await render();
  await togglePreview("p4-shelves-detail", true);
  const row = container.querySelector<HTMLButtonElement>("button[aria-pressed]")!;
  await act(async () => row.click());
  expect(row.getAttribute("aria-pressed")).toBe("true");
  expect(calls.shelfDetail).not.toHaveBeenCalled();
  expect(calls.shelfDiff).not.toHaveBeenCalled();
  await togglePreview("p4-shelves-detail", false);
  const path = shelf.files[1].depotPath;
  await act(async () => container.querySelector<HTMLButtonElement>(`button[aria-label="${path}"]`)!.click());
  await togglePreview("p4-shelves-detail", true);
  await togglePreview("p4-shelves-detail", false);
  expect(calls.listShelves).toHaveBeenCalledOnce();
  expect(calls.shelfDetail).toHaveBeenCalledExactlyOnceWith(shelf.id);
  expect(calls.shelfDiff).toHaveBeenCalledTimes(2);
  expect(calls.shelfDiff).toHaveBeenLastCalledWith(path, shelf.id);
  expect(row.getAttribute("aria-pressed")).toBe("true");
});

it("does not start a diff when a shelf description finishes after hiding", async () => {
  let finish!: (detail: P4Changelist) => void;
  calls.shelfDetail.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await render();
  await act(async () => container.querySelector<HTMLButtonElement>("button[aria-pressed]")!.click());
  await togglePreview("p4-shelves-detail", true);
  await act(async () => finish(shelf));
  expect(calls.shelfDiff).not.toHaveBeenCalled();
  await togglePreview("p4-shelves-detail", false);
  expect(calls.shelfDiff).toHaveBeenCalledExactlyOnceWith(shelf.files[0].depotPath, shelf.id);
});

it("hides and restores the pending diff without changing the shelf selection", async () => {
  await act(async () => root.render(<TooltipProvider><P4Pending showHistory={false} onToggleHistory={vi.fn()} /></TooltipProvider>));
  await click("app.ts#1");
  const toggle = container.querySelector<HTMLButtonElement>('[aria-label="Hide diff"]')!;
  const diff = document.getElementById(toggle.getAttribute("aria-controls")!)!;
  await act(async () => toggle.click());
  expect(diff.hidden).toBe(true);
  expect(toggle.getAttribute("aria-label")).toBe("Show diff");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  await act(async () => toggle.click());
  expect(diff.hidden).toBe(false);
  expect(toggle.getAttribute("aria-expanded")).toBe("true");
  expect(calls.selectFile).toHaveBeenCalledExactlyOnceWith("//depot/app.ts", true, "120");
});

it.each(["Pending", "Team Shelves"])("compares the right-clicked shelf file from %s without restoring it", async view => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const compare = vi.spyOn(p4Api, "compareShelf").mockResolvedValue({
    action: "edit", binary: false, shelf: "shelved", workspace: "local", workspaceMissing: false, fingerprint: "reviewed",
  });
  const path = shelf.files[1].depotPath;
  try {
    if (view === "Pending") {
      await act(async () => root.render(<TooltipProvider><P4Pending showHistory={false} onToggleHistory={vi.fn()} /></TooltipProvider>));
    } else {
      await render();
      await act(async () => container.querySelector<HTMLButtonElement>("button[aria-pressed]")!.click());
    }
    const target = view === "Pending" ? button("theme.ts#1") : container.querySelector<HTMLButtonElement>(`button[aria-label="${path}"]`)!;
    await act(async () => { target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })); });
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(node => node.textContent === "Compare with workspace")!;
    await act(async () => item.click());
    expect(compare).toHaveBeenCalledExactlyOnceWith(connection, path, shelf.id);
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(path);
    expect(calls.previewUnshelve).not.toHaveBeenCalled();
    expect(calls.restoreShelf).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

it("returns from File history to the filtered team shelf and the right-clicked file", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const visit = (visible: boolean) => act(async () => root.render(
    <TooltipProvider><P4TreeCacheProvider>{visible && <P4Shelves />}</P4TreeCacheProvider></TooltipProvider>
  ));
  const open = vi.fn();
  const stop = onShowTree(open);
  try {
    await visit(true);
    await field('select[aria-label="User"]', "alice", true);
    await field("input", "Improve");
    await act(async () => container.querySelector<HTMLButtonElement>("button[aria-pressed]")!.click());
    const path = shelf.files[1].depotPath;
    const target = container.querySelector<HTMLButtonElement>(`button[aria-label="${path}"]`)!;
    await act(async () => { target.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 })); });
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(node => node.textContent === "File history")!;
    await act(async () => item.click());
    expect(open).toHaveBeenCalledExactlyOnceWith({ mode: "depot", historyPath: path });
    await visit(false);
    await visit(true);
    expect(container.querySelector("input")?.value).toBe("Improve");
    expect(calls.listShelves).toHaveBeenLastCalledWith("alice", "", null);
    expect(calls.shelfDiff).toHaveBeenLastCalledWith(path, shelf.id);
  } finally { stop(); vi.unstubAllGlobals(); }
});

it("places a shelf selection at its drop target once and ignores cancelled drags", async () => {
  await act(async () => root.render(<TooltipProvider><P4Pending showHistory={false} onToggleHistory={vi.fn()} /></TooltipProvider>));
  const file = button("app.ts#1");
  const target = container.querySelector<HTMLElement>('[data-drop="open"][data-change="default"]')!;
  Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => target });
  async function drag(end: "pointerup" | "pointercancel") {
    await act(async () => {
      file.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0 }));
      window.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 20, buttons: 1 }));
      window.dispatchEvent(new PointerEvent(end, { pointerId: 1, clientX: 20 }));
    });
  }
  try {
    await act(async () => { file.click(); button("theme.ts#1").dispatchEvent(new MouseEvent("click", { bubbles: true, ctrlKey: true })); });
    await drag("pointercancel");
    expect(calls.placeFiles).not.toHaveBeenCalled();
    await drag("pointerup");
    expect(calls.placeFiles).toHaveBeenCalledExactlyOnceWith(shelf.files.map(entry => ({
      path: entry.depotPath, change: shelf.id, shelved: true,
    })), "default", false);
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(calls.previewUnshelve).not.toHaveBeenCalled();
  } finally {
    Reflect.deleteProperty(document, "elementFromPoint");
  }
});

it("browses shelves without selecting restore files and moves restoration into a modal", async () => {
  await render();expect(calls.listShelves).toHaveBeenCalledWith("","",null);
  await act(async () => (document.querySelector('button[aria-pressed]') as HTMLButtonElement).click());
  expect(document.querySelectorAll('[role="checkbox"]')).toHaveLength(0);
  expect(document.querySelector('[aria-label="Pending changelist"]')).toBeNull();
  await click("Restore…");expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(document.querySelectorAll('[role="checkbox"]')).toHaveLength(3);
  expect(calls.previewUnshelve).not.toHaveBeenCalled();expect(calls.restoreShelf).not.toHaveBeenCalled();
});

it("passes user and workspace filters together and resets the workspace when the user changes", async () => {
  await render();await field('select[aria-label="User"]',"alice",true);await field('select[aria-label="Workspace"]',"main",true);
  expect(calls.listShelves).toHaveBeenLastCalledWith("alice","main",null);
  await field('select[aria-label="User"]',"",true);expect(calls.listShelves).toHaveBeenLastCalledWith("","",null);
});

it("ignores an earlier shelf response after the filters change", async () => {
  let finish!: (page: {changes:P4Changelist[];hasMore:boolean;scannedThrough:null}) => void;
  calls.listShelves.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
  calls.listShelves.mockResolvedValueOnce({changes:[{...shelf,id:"200",description:"Filtered shelf"}],hasMore:false,scannedThrough:null});
  await render();await field('select[aria-label="User"]',"alice",true);
  expect(document.body.textContent).toContain("Filtered shelf");
  await act(async () => finish({changes:[shelf],hasMore:false,scannedThrough:null}));
  expect(document.body.textContent).toContain("Filtered shelf");expect(document.body.textContent).not.toContain("Improve settings");
});

it("restores the selected files to their destination without requiring a preview", async () => {
  await render(true);
  await toggle("//depot/theme.ts");
  await field('select[aria-label="Pending changelist"]', "121", true);
  await click("Restore 1 file");
  expect(calls.restoreShelf).toHaveBeenCalledExactlyOnceWith({
    changeId: "120", target: "121", files: ["//depot/app.ts"], stream: "",
  }, undefined);
  expect(calls.previewUnshelve).not.toHaveBeenCalled();
  expect(calls.closed).toHaveBeenCalledOnce();
});

it("shows the shared shelf directory once and disambiguates matching filenames", async () => {
  const directory = "//depot/render/";
  const files = ["surface-pass", "surface-cache"].map(folder => ({
    ...shelf.files[0], depotPath: directory + folder + "/shader.txt",
  }));
  await act(async () => root.render(<TooltipProvider><RestoreShelfDialog detail={{ ...shelf, files }} onClose={calls.closed} /></TooltipProvider>));
  expect(document.querySelectorAll(`[title="${directory}"]`)).toHaveLength(1);
  for (const file of files) {
    const checkbox = document.querySelector(`[role="checkbox"][aria-label="${file.depotPath}"]`)!;
    const row = checkbox.closest("label")!;
    expect(row.textContent).toBe("shader.txt#1" + file.depotPath.split("/").at(-2));
    expect(row.querySelector(`[title="${file.depotPath}"]`)).not.toBeNull();
  }
});

it("disables restore for an empty selection and while a restore is running", async () => {
  let finish!: () => void;
  calls.restoreShelf.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve; }));
  await render(true);
  await toggle("//depot/theme.ts");
  await toggle("//depot/app.ts");
  expect(button("Preview").disabled).toBe(true);
  expect(button("Restore 0 files").disabled).toBe(true);
  await toggle("//depot/theme.ts");
  await click("Restore 1 file");
  expect(button("Restore 1 file").disabled).toBe(true);
  await click("Restore 1 file");
  expect(calls.restoreShelf).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(calls.closed).toHaveBeenCalledOnce();
});

it("invalidates the preview when the selection, mapping or destination changes", async () => {
  await render(true);
  await click("Preview");
  expect(document.querySelector("pre")?.textContent).toBe(preview.output);
  await toggle("//depot/theme.ts");
  expect(document.querySelector("pre")).toBeNull();
  await click("Preview");
  await field("#shelf-stream-mapping", "//depot/dev");
  expect(document.querySelector("pre")).toBeNull();
  expect([...document.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')].every(node => node.disabled)).toBe(true);
  await click("Preview");
  await field('select[aria-label="Pending changelist"]', "121", true);
  expect(document.querySelector("pre")).toBeNull();
  await click("Restore 2 files");
  expect(calls.restoreShelf).toHaveBeenCalledWith({
    changeId: "120", target: "121", files: shelf.files.map(file => file.depotPath), stream: "//depot/dev",
  }, undefined);
});

it("checks an optional preview at restore time and keeps a rejected restore open", async () => {
  const stale = new Error("The workspace changed. Preview again.");
  calls.restoreShelf.mockRejectedValueOnce(stale).mockRejectedValueOnce(stale);
  await render(true);
  await click("Preview");
  await click("Restore 2 files");
  expect(calls.restoreShelf).toHaveBeenCalledExactlyOnceWith({
    changeId: "120", target: "default", files: shelf.files.map(file => file.depotPath), stream: "",
  }, preview);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("workspace changed");
  expect(calls.closed).not.toHaveBeenCalled();
  expect(document.querySelector("pre")).toBeNull();
  await click("Restore 2 files");
  expect(calls.restoreShelf.mock.lastCall?.[1]).toBe(preview);
  const updated = { ...preview, fingerprint: "updated" };
  calls.previewUnshelve.mockResolvedValueOnce(updated);
  await click("Preview");
  await click("Restore 2 files");
  expect(calls.restoreShelf.mock.lastCall?.[1]).toBe(updated);
  expect(calls.closed).toHaveBeenCalledOnce();
});

it("opens the pending shelf from its menu and restores only the selected files in the current stream", async () => {
  const source = {...shelf, files: shelf.files.map(file => ({...file, depotPath: file.depotPath.replace("//depot/", "//project/main/")}))};
  calls.shelfDetail.mockResolvedValue(source);
  await act(async () => root.render(<TooltipProvider><PendingRestoreShelfDialog id="120" initialTarget="default"
    initialFiles={["//project/main/app.ts"]} onClose={calls.closed} /></TooltipProvider>));
  expect(calls.shelfDetail).toHaveBeenCalledExactlyOnceWith("120");
  expect(document.body.textContent).toContain("//project/dev");
  await click("Restore 1 file");
  expect(calls.restoreShelf).toHaveBeenCalledWith({changeId:"120",target:"default",files:["//project/main/app.ts"],stream:""}, undefined);
});

it("clears picked shelf files when a pending filter hides their changelist", async () => {
  await act(async () => root.render(<TooltipProvider><P4Pending showHistory={false} onToggleHistory={vi.fn()} /></TooltipProvider>));
  await field('input[type="search"]', "//depot/app");
  await click("app.ts#1");
  expect(button("app.ts#1").getAttribute("aria-pressed")).toBe("true");
  await field('input[type="search"]', "#999");
  expect(container.textContent).toContain("No matching changelists");
  await click("Clear filter");
  expect(button("app.ts#1").getAttribute("aria-pressed")).toBe("false");
});

it("shows only the off-page submitted jump result even with a matching local description", async () => {
  calls.revisionDiff.mockResolvedValue(null);
  const jump = { ...shelf, id: "42", description: "Off-page result", status: "submitted" };
  const history = { ...submittedModel, submitted: [{ ...shelf, description: "Unrelated 42" }],
    submittedDetail: jump, selectedSubmitted: jump.id };
  await act(async () => root.render(<TooltipProvider><P4Submitted history={history} jump={jump} /></TooltipProvider>));
  expect(container.textContent).toContain("Off-page result");
  expect(container.textContent).not.toContain("Unrelated 42");
  expect(container.textContent).toContain("app.ts");
});

it("shows a cached job during revalidation and keeps files usable after access is lost", async () => {
  const owner = { ...connection, server: "primary", charset: "" };
  const page = { jobs: [{ id: "ISSUE-12", description: "Previous title", status: "open" }], more: false };
  let finish!: (result: typeof page) => void;
  vi.mocked(p4Api.submittedJobs).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const previous = connection;
  connection = owner;
  try {
    submittedJobs.remember(owner, shelf.id, page);
    await act(async () => root.render(<TooltipProvider><P4Submitted /></TooltipProvider>));
    expect(container.textContent).toContain("Previous title");
    await act(async () => invalidateJobs(owner, "account", "access"));
    expect(container.textContent).not.toContain("Previous title");
    await act(async () => finish(page));
    expect(container.textContent).not.toContain("Previous title");
    expect(p4Api.submittedJobs).toHaveBeenCalledTimes(1);
    calls.revisionDiff.mockResolvedValue(null);
    await click("theme.ts#1");
    expect(calls.revisionDiff).toHaveBeenCalledExactlyOnceWith("//depot/theme.ts", "1");
  } finally {
    connection = previous;
  }
});
