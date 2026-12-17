// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { SettingsDialog } from "@/components/settings-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { defaultPrefs } from "@/lib/prefs";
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
  expect(actions.update).toHaveBeenLastCalledWith(expect.objectContaining({ codeFontFamily: "", codeFontSize: 12 }));
});
