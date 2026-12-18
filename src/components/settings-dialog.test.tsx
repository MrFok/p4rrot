// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsDialog } from "@/components/settings-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { defaultPrefs } from "@/lib/prefs";
import { readShortcuts, saveShortcuts } from "@/lib/p4-shortcuts";
import { setLanguagePreference } from "@/i18n";
import type { loadSettingsData } from "@/lib/settings-data";

const actions = vi.hoisted(() => ({load:vi.fn(),update:vi.fn()}));
const prefs = {...defaultPrefs,editorId:"vscode",terminalId:"terminal"};
vi.mock("@/state/workspace-context", () => ({useWorkspacePick:() => ({prefs,updatePrefs:actions.update})}));
vi.mock("@/lib/settings-data", () => ({loadSettingsData:actions.load}));
vi.mock("next-themes", () => ({useTheme:() => ({theme:"dark",setTheme:vi.fn()})}));
let root:Root,container:HTMLDivElement,resolve:(data:Awaited<ReturnType<typeof loadSettingsData>>) => void;
function data(editorAvailable=true): Awaited<ReturnType<typeof loadSettingsData>> {
  return {prefs,editors:[{id:"system",name:"System default app",available:true},{id:"vscode",name:"Visual Studio Code",available:editorAvailable}],terminals:[{id:"auto",name:"System default",available:true},{id:"terminal",name:"Terminal",available:true}],guiTools:[],p4Executables:{pathP4:null,active:null},incomplete:false};
}
beforeEach(() => {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});setLanguagePreference("en");vi.resetAllMocks();
  vi.stubGlobal("ResizeObserver",class {observe(){} unobserve(){} disconnect(){}});
  actions.load.mockReturnValue(new Promise(done => {resolve=done;}));
  container=document.createElement("div");document.body.append(container);root=createRoot(container);
});
afterEach(async () => {await act(async () => root.unmount());container.remove();vi.unstubAllGlobals();});
async function render(section:"general"|"perforce"="general") {await act(async () => root.render(<TooltipProvider><SettingsDialog open initialSection={section} onOpenChange={() => {}} /></TooltipProvider>));}
async function click(text:string) {await act(async () => [...document.querySelectorAll("button")].find(button => button.textContent?.trim() === text)!.click());}

it("identifies a reserved legacy shortcut and lets the user reset just that row", async () => {
  localStorage.setItem("p4rrot.shortcuts", JSON.stringify({ viewChanges: "Ctrl+F", refreshWorkspace: "F8" }));
  try {
    await render();
    await act(async () => resolve(data()));
    await click("Shortcuts");
    expect(document.body.textContent).toContain("Ctrl+F is reserved");
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Reset shortcut for Pending"]')!.click());
    expect(document.body.textContent).not.toContain("Ctrl+F is reserved");
    expect(readShortcuts().refreshWorkspace?.key).toBe("F8");
  } finally {
    await act(async () => { saveShortcuts(null); });
  }
});

it("filters shortcuts by key, rejects conflicts, cancels and restores without losing other bindings", async () => {
  saveShortcuts('<Shortcut command="Refresh" key="F8"/>');
  try {
    await render();
    await act(async () => resolve(data()));
    await click("Shortcuts");
    const search = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    async function filter(value: string) {
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(search, value);
        search.dispatchEvent(new Event("input", { bubbles: true }));
      });
    }
    await filter("ctrl+d");
    const diff = document.querySelector<HTMLButtonElement>('[aria-label="Record shortcut for Diff selected files"]')!;
    expect(diff.textContent).toBe("Ctrl+D");
    await act(async () => diff.click());
    await act(async () => { diff.dispatchEvent(new KeyboardEvent("keydown", { key: "F9", bubbles: true })); });
    expect(readShortcuts().diff?.key).toBe("F9");
    await filter("ctrl+1");
    expect(document.body.textContent).toContain("Pending");
    expect(document.body.textContent).not.toContain("Refresh workspace");
    await filter("pending");
    const button = document.querySelector<HTMLButtonElement>('[aria-label="Record shortcut for Pending"]')!;
    async function press(key: string, options: KeyboardEventInit = {}) {
      await act(async () => { button.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...options })); });
    }
    await act(async () => button.click());
    await press("F8");
    expect(document.querySelector('[role="alert"]')?.textContent).toContain("Refresh workspace");
    await press("Escape");
    expect(readShortcuts().viewChanges).toBeUndefined();
    expect(button.getAttribute("aria-pressed")).toBe("false");
    await act(async () => button.click());
    await press("!", { code: "Digit1", ctrlKey: true, shiftKey: true });
    expect(button.textContent).toBe("Ctrl+Shift+1");
    expect(readShortcuts().viewChanges).toMatchObject({ key: "1", mod: true, shift: true });
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Reset shortcut for Pending"]')!.click());
    expect(button.textContent).toBe("Ctrl+1");
    expect(readShortcuts().refreshWorkspace?.key).toBe("F8");
    await click("Reset all");
    expect(readShortcuts()).toEqual({});
  } finally {
    await act(async () => { saveShortcuts(null); });
  }
});

it("shows loading placeholders instead of temporary application and preference values", async () => {
  await render();
  expect(document.querySelector('#editor-app')).toBeNull();expect(document.querySelector('#terminal-app')).toBeNull();
  expect(document.querySelector('#language-choice')).toBeNull();expect(document.querySelector('#theme-choice')).toBeNull();
  expect(document.querySelectorAll('[role="status"][aria-label="Loading Application"]')).toHaveLength(2);
  expect(document.body.textContent).not.toContain("System default app");
  await act(async () => resolve(data()));
  expect(document.querySelector('#editor-app')?.textContent).toContain("Visual Studio Code");
  expect(document.querySelector('#terminal-app')?.textContent).toContain("Terminal");
  expect(document.body.textContent).not.toContain("Author avatars");expect(actions.update).not.toHaveBeenCalled();
});

it("preserves the configured application label when it is unavailable", async () => {
  await render();await act(async () => resolve(data(false)));
  expect(document.querySelector('#editor-app')?.textContent).toContain("Visual Studio Code");
  expect(document.querySelector('#editor-app')?.textContent).not.toContain("System default app");
});

it("offers Perforce settings without Git setup", async () => {
  await render();
  await act(async () => resolve(data()));
  expect(document.body.textContent).not.toContain("Git");
  await click("Perforce");
  const choice = document.querySelector('button[aria-labelledby]') as HTMLButtonElement;
  expect(choice.textContent).toContain("Built-in");await act(async () => choice.dispatchEvent(new KeyboardEvent("keydown",{key:"ArrowDown",bubbles:true})));
  expect([...document.querySelectorAll('[role="menuitemradio"]')].map(item => item.textContent)).toEqual(["Built-in"]);
});

it("saves the Perforce file tree order without changing sidebar order", async () => {
  actions.update.mockImplementation(async value => value);
  await render("perforce");
  await act(async () => resolve(data()));
  const picker = document.getElementById("p4-tree-order")!;
  expect(picker.textContent).toBe("Depot first");
  await act(async () => picker.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  const option = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === "Workspace first")!;
  await act(async () => option.click());
  expect(actions.update).toHaveBeenCalledWith(expect.objectContaining({
    p4TreeOrder: "workspaceFirst",
    p4SidebarOrder: prefs.p4SidebarOrder,
  }));
});

it("saves a custom Get Latest threshold and keeps it when confirmation is disabled", async () => {
  actions.update.mockImplementation(async value => value);
  prefs.p4ConfirmLargeSync = true;
  try {
    await render("perforce");
    await act(async () => resolve(data()));
    const input = document.querySelector<HTMLInputElement>('input[aria-label="File threshold"]')!;
    await act(async () => {
      input.focus();
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "250");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => input.blur());
    expect(actions.update).toHaveBeenLastCalledWith(expect.objectContaining({ p4SyncFileLimit: 250 }));
    const toggle = input.parentElement!.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
    await act(async () => toggle.click());
    expect(actions.update).toHaveBeenLastCalledWith(expect.objectContaining({ p4SyncFileLimit: 250, p4ConfirmLargeSync: false }));
  } finally {
    prefs.p4ConfirmLargeSync = false;
  }
});

it("keeps automatic conflict resolution opt-in in Perforce settings", async () => {
  actions.update.mockImplementation(async value => value);
  await render("perforce");
  await act(async () => resolve(data()));
  const label = [...document.querySelectorAll("label")].find(item => item.textContent?.includes("Try auto-resolving conflicts"));
  const toggle = label?.querySelector<HTMLButtonElement>('[role="checkbox"]');
  expect(toggle?.getAttribute("aria-checked")).toBe("false");
  await act(async () => toggle!.click());
  expect(actions.update).toHaveBeenLastCalledWith(expect.objectContaining({ p4AutoResolveAfterSync: true }));
});

it("saves the selected Perforce executable", async () => {
  const loaded = data();
  loaded.prefs = { ...prefs, extraGitPaths: ["/custom/git"], extraP4Paths: ["/custom/p4"] };
  loaded.p4Executables = { pathP4: "/bin/p4", active: "/bin/p4" };
  actions.update.mockImplementation(async value => value);
  await render("perforce");
  await act(async () => resolve(loaded));
  const tool = "p4";
  const picker = [...document.querySelectorAll("button")].find(button => button.textContent?.includes("/bin/" + tool))!;
  await act(async () => picker.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  const option = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === "/custom/" + tool)!;
  await act(async () => option.click());
  expect(actions.update).toHaveBeenCalledWith(expect.objectContaining({
    gitPath: "",
    p4Path: "/custom/p4",
  }));
});

it("previews, saves and resets code fonts", async () => {
  actions.update.mockImplementation(async value => value);
  await render();
  await act(async () => resolve(data()));
  async function choose(id: string, label: string) {
    await act(async () => { document.getElementById(id)!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
    await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === label)!.click());
  }
  await choose("code-font-family", "Consolas");
  await choose("code-font-size", "18px");
  expect(document.querySelector("code")!.style.fontFamily).toContain("Consolas");
  expect(document.querySelector("code")!.style.fontSize).toBe("18px");
  expect(actions.update).toHaveBeenLastCalledWith(expect.objectContaining({ codeFontFamily: "Consolas", codeFontSize: 18 }));
  await click("Reset");
  expect(actions.update).toHaveBeenLastCalledWith(expect.objectContaining({ codeFontFamily: "", codeFontSize: 13 }));
});
