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

const actions = vi.hoisted(() => ({ load: vi.fn(), update: vi.fn(), close: vi.fn(), theme: vi.fn() }));
vi.mock("@/lib/font-families", () => ({ listFontFamilies: async () => ["Consolas"] }));
vi.mock("./app-updates", () => ({
  UpdatesSettings: ({ automatic, onAutomaticChange, unsaved }: {
    automatic: boolean; onAutomaticChange: (value: boolean) => void; unsaved: boolean;
  }) => <>
    <button aria-pressed={automatic} onClick={() => onAutomaticChange(!automatic)}>Automatic updates</button>
    <button disabled={unsaved}>Restart</button>
  </>,
}));
const prefs = {...defaultPrefs,editorId:"vscode",terminalId:"terminal"};
vi.mock("@/state/workspace-context", () => ({useWorkspacePick:() => ({prefs,updatePrefs:actions.update})}));
vi.mock("@/lib/settings-data", () => ({loadSettingsData:actions.load}));
vi.mock("next-themes", () => ({useTheme:() => ({theme:"dark",setTheme:actions.theme})}));
let root:Root,container:HTMLDivElement,resolve:(data:Awaited<ReturnType<typeof loadSettingsData>>) => void;
function data(editorAvailable=true): Awaited<ReturnType<typeof loadSettingsData>> {
  return {prefs,editors:[{id:"system",name:"System default app",available:true},{id:"vscode",name:"Visual Studio Code",available:editorAvailable}],terminals:[{id:"auto",name:"System default",available:true},{id:"terminal",name:"Terminal",available:true}],guiTools:[],p4Executables:{pathP4:null,active:null},incomplete:false};
}
beforeEach(() => {
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});setLanguagePreference("en");vi.resetAllMocks();
  vi.stubGlobal("ResizeObserver",class {observe(){} unobserve(){} disconnect(){}});
  actions.update.mockImplementation(async value => value);
  actions.load.mockReturnValue(new Promise(done => {resolve=done;}));
  container=document.createElement("div");document.body.append(container);root=createRoot(container);
});
afterEach(async () => {await act(async () => root.unmount());container.remove();saveShortcuts(null);vi.unstubAllGlobals();});
async function render(section: "general" | "perforce" = "general", open = true) {
  await act(async () => root.render(<TooltipProvider>
    <SettingsDialog open={open} initialSection={section} onOpenChange={actions.close} />
  </TooltipProvider>));
}
function button(text: string) {
  return [...document.querySelectorAll("button")].find(button => button.textContent?.trim() === text)!;
}
async function click(text: string) {
  await act(async () => button(text).click());
}
async function choose(id: string, label: string) {
  await act(async () => { document.getElementById(id)!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })); });
  await act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"], [role="option"]')].find(item => item.textContent === label)!.click());
}
async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    input.focus();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("identifies a reserved legacy shortcut and lets the user reset just that row", async () => {
  localStorage.setItem("p4rrot.shortcuts", JSON.stringify({ viewChanges: "Ctrl+F", refreshWorkspace: "F8" }));
  try {
    await render();
    await act(async () => resolve(data()));
    await click("Shortcuts");
    expect(document.body.textContent).toContain("Ctrl+F is reserved");
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Reset shortcut for Pending"]')!.click());
    expect(document.body.textContent).not.toContain("Ctrl+F is reserved");
    expect(localStorage.getItem("p4rrot.shortcuts")).toContain("Ctrl+F");
    await click("Save");
    expect(localStorage.getItem("p4rrot.shortcuts")).not.toContain("Ctrl+F");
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
    expect(readShortcuts().diff).toBeUndefined();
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
    expect(readShortcuts().viewChanges).toBeUndefined();
    await act(async () => document.querySelector<HTMLButtonElement>('[aria-label="Reset shortcut for Pending"]')!.click());
    expect(button.textContent).toBe("Ctrl+1");
    expect(readShortcuts().refreshWorkspace?.key).toBe("F8");
    await click("Reset all");
    expect(readShortcuts().refreshWorkspace?.key).toBe("F8");
    await click("Save");
    expect(readShortcuts()).toEqual({});
  } finally {
    await act(async () => { saveShortcuts(null); });
  }
});

it("shows loading placeholders instead of temporary application and preference values", async () => {
  await render();
  expect(button("Save").disabled).toBe(true);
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
  await render("perforce");
  await act(async () => resolve(data()));
  expect(document.getElementById("p4-tree-order")?.textContent).toBe("Depot first");
  await choose("p4-tree-order", "Workspace first");
  expect(actions.update).not.toHaveBeenCalled();
  await click("Save");
  expect(actions.update).toHaveBeenCalledWith(expect.objectContaining({
    p4TreeOrder: "workspaceFirst",
    p4SidebarOrder: prefs.p4SidebarOrder,
  }));
});

it("saves a custom Get Latest threshold and keeps it when confirmation is disabled", async () => {
  prefs.p4ConfirmLargeSync = true;
  try {
    await render("perforce");
    await act(async () => resolve(data()));
    const input = document.querySelector<HTMLInputElement>('input[aria-label="File threshold"]')!;
    await type(input, "250");
    await act(async () => input.blur());
    expect(actions.update).not.toHaveBeenCalled();
    const toggle = input.parentElement!.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
    await act(async () => toggle.click());
    expect(actions.update).not.toHaveBeenCalled();
    await click("Save");
    expect(actions.update).toHaveBeenLastCalledWith(expect.objectContaining({ p4SyncFileLimit: 250, p4ConfirmLargeSync: false }));
  } finally {
    prefs.p4ConfirmLargeSync = false;
  }
});

it("keeps automatic conflict resolution opt-in in Perforce settings", async () => {
  await render("perforce");
  await act(async () => resolve(data()));
  const label = [...document.querySelectorAll("label")].find(item => item.textContent?.includes("Try auto-resolving conflicts"));
  const toggle = label?.querySelector<HTMLButtonElement>('[role="checkbox"]');
  expect(toggle?.getAttribute("aria-checked")).toBe("false");
  await act(async () => toggle!.click());
  expect(actions.update).not.toHaveBeenCalled();
  await click("Save");
  expect(actions.update).toHaveBeenLastCalledWith(expect.objectContaining({ p4AutoResolveAfterSync: true }));
});

it("saves the selected Perforce executable", async () => {
  const loaded = data();
  loaded.prefs = { ...prefs, extraGitPaths: ["/custom/git"], extraP4Paths: ["/custom/p4"] };
  loaded.p4Executables = { pathP4: "/bin/p4", active: "/bin/p4" };
  await render("perforce");
  await act(async () => resolve(loaded));
  const tool = "p4";
  const picker = [...document.querySelectorAll("button")].find(button => button.textContent?.includes("/bin/" + tool))!;
  await act(async () => picker.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })));
  const option = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(item => item.textContent === "/custom/" + tool)!;
  await act(async () => option.click());
  expect(actions.update).not.toHaveBeenCalled();
  await click("Save");
  expect(actions.update).toHaveBeenCalledWith(expect.objectContaining({
    gitPath: "",
    p4Path: "/custom/p4",
    extraP4Paths: ["/custom/p4"],
    extraGitPaths: ["/custom/git"],
  }));
});

it("previews, saves and resets code fonts", async () => {
  await render();
  await act(async () => resolve(data()));
  await choose("code-font-family", "Consolas");
  await choose("code-font-size", "18px");
  expect(document.querySelector("code")!.style.fontFamily).toContain("Consolas");
  expect(document.querySelector("code")!.style.fontSize).toBe("18px");
  await click("Reset");
  expect(document.querySelector("code")!.style.fontSize).toBe("13px");
  await choose("code-font-family", "Consolas");
  expect(actions.update).not.toHaveBeenCalled();
  await click("Save");
  expect(actions.update).toHaveBeenCalledWith(expect.objectContaining({ codeFontFamily: "Consolas", codeFontSize: 13 }));
});

it.each(["Cancel", "Close"])("discards preferences, theme and shortcuts on %s", async action => {
  await render();
  await act(async () => resolve(data()));
  expect(button("Automatic updates").getAttribute("aria-pressed")).toBe("false");
  await click("Automatic updates");
  await choose("theme-choice", "Light");
  await click("Shortcuts");
  const diff = document.querySelector<HTMLButtonElement>('[aria-label="Record shortcut for Diff selected files"]')!;
  await act(async () => diff.click());
  await act(async () => { diff.dispatchEvent(new KeyboardEvent("keydown", { key: "F9", bubbles: true })); });
  expect(diff.textContent).toBe("F9");
  await click(action);
  expect(actions.close).toHaveBeenCalledWith(false);
  await render("general", false);
  await render();
  expect(button("Automatic updates").getAttribute("aria-pressed")).toBe("false");
  expect(document.getElementById("theme-choice")?.textContent).toBe("Dark");
  expect(readShortcuts()).toEqual({});
  expect(actions.update).not.toHaveBeenCalled();
  expect(actions.theme).not.toHaveBeenCalled();
});

it("retains changes across sections and a failed save, then commits the full draft on retry", async () => {
  actions.update.mockRejectedValueOnce(new Error("Write failed"));
  await render();
  await act(async () => resolve(data()));
  await click("Automatic updates");
  await choose("theme-choice", "Light");
  await choose("language-choice", "Chinese");
  await click("Perforce");
  await choose("p4-tree-order", "Workspace first");
  await click("Edit shortcuts");
  const diff = document.querySelector<HTMLButtonElement>('[aria-label="Record shortcut for Diff selected files"]')!;
  await act(async () => diff.click());
  await act(async () => { diff.dispatchEvent(new KeyboardEvent("keydown", { key: "F9", bubbles: true })); });
  await click("General");
  expect(button("Automatic updates").getAttribute("aria-pressed")).toBe("true");
  expect(document.getElementById("theme-choice")?.textContent).toBe("Light");
  expect(actions.update).not.toHaveBeenCalled();
  await click("Save");
  expect(document.body.textContent).toContain("Write failed");
  expect(actions.close).not.toHaveBeenCalled();
  expect(actions.theme).not.toHaveBeenCalled();
  expect(readShortcuts()).toEqual({});
  await click("Perforce");
  expect(document.getElementById("p4-tree-order")?.textContent).toBe("Workspace first");
  await click("Shortcuts");
  expect(document.querySelector('[aria-label="Record shortcut for Diff selected files"]')?.textContent).toBe("F9");
  await click("Save");
  expect(actions.update).toHaveBeenCalledTimes(2);
  expect(actions.update).toHaveBeenLastCalledWith({ ...prefs, language: "zh-CN", automaticUpdates: true, p4TreeOrder: "workspaceFirst" });
  expect(actions.theme).toHaveBeenCalledWith("light");
  expect(readShortcuts().diff?.key).toBe("F9");
  expect(actions.close).toHaveBeenCalledWith(false);
});

it("prevents dismissal and repeat submissions while saving", async () => {
  let finish!: () => void;
  actions.update.mockReturnValueOnce(new Promise(done => { finish = () => done(prefs); }));
  await render();
  await act(async () => resolve(data()));
  await click("Automatic updates");
  await click("Save");
  expect(button("Saving…").disabled).toBe(true);
  expect(button("Restart").disabled).toBe(true);
  await click("Saving…");
  await click("Cancel");
  await click("Close");
  expect(actions.close).not.toHaveBeenCalled();
  expect(actions.update).toHaveBeenCalledTimes(1);
  await act(async () => finish());
  expect(actions.close).toHaveBeenCalledWith(false);
});

it("guards restart for pending preferences, theme and shortcut imports across sections", async () => {
  await render();
  await act(async () => resolve(data()));
  expect(button("Restart").disabled).toBe(false);
  await click("Automatic updates");
  expect(button("Restart").disabled).toBe(true);
  await click("Automatic updates");
  expect(button("Restart").disabled).toBe(false);
  await choose("theme-choice", "Light");
  expect(button("Restart").disabled).toBe(true);
  await choose("theme-choice", "Dark");
  expect(button("Restart").disabled).toBe(false);
  await click("Perforce");
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  let finish!: (xml: string) => void;
  const file = { size: 50, text: () => new Promise<string>(done => { finish = done; }) };
  Object.defineProperty(input, "files", { value: [file] });
  await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
  await click("General");
  expect(button("Save").disabled).toBe(true);
  await act(async () => finish('<Shortcut command="Refresh" key="F8"/>'));
  expect(button("Restart").disabled).toBe(true);
  expect(readShortcuts()).toEqual({});
  await click("Shortcuts");
  expect(document.querySelector('[aria-label="Record shortcut for Refresh workspace"]')?.textContent).toBe("F8");
  await click("Save");
  expect(actions.update).not.toHaveBeenCalled();
  expect(actions.theme).not.toHaveBeenCalled();
  expect(readShortcuts().refreshWorkspace?.key).toBe("F8");
});

it("rejects invalid thresholds and includes a corrected value still focused at Save", async () => {
  await render("perforce");
  await act(async () => resolve(data()));
  const input = document.querySelector<HTMLInputElement>('input[aria-label="File threshold"]')!;
  await act(async () => input.parentElement!.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click());
  await type(input, "1.5");
  await click("Save");
  expect(actions.update).not.toHaveBeenCalled();
  expect(actions.close).not.toHaveBeenCalled();
  expect(input.value).toBe("1.5");
  await type(input, "251");
  await click("Save");
  expect(actions.update).toHaveBeenCalledWith(expect.objectContaining({ p4SyncFileLimit: 251, p4ConfirmLargeSync: true }));
});

it("checks custom font validity before saving other preferences", async () => {
  await render();
  await act(async () => resolve(data()));
  await click("Automatic updates");
  await choose("code-font-family", "Custom");
  const input = document.querySelector<HTMLInputElement>('[aria-label="Custom font family"]')!;
  await type(input, "Invalid!");
  await click("Save");
  expect(actions.update).not.toHaveBeenCalled();
  expect(actions.close).not.toHaveBeenCalled();
  await type(input, "Example Mono");
  await click("Save");
  expect(actions.update).toHaveBeenCalledWith(expect.objectContaining({ codeFontFamily: "Example Mono", automaticUpdates: true }));
});

it("retains shortcuts on a storage error and retries without rewriting saved preferences", async () => {
  saveShortcuts('<Shortcut command="Refresh" key="F8"/>');
  await render();
  await act(async () => resolve(data()));
  await click("Automatic updates");
  await click("Shortcuts");
  await click("Reset all");
  const remove = vi.spyOn(Storage.prototype, "removeItem").mockImplementationOnce(() => { throw new Error("Unavailable"); });
  try {
    await click("Save");
    expect(actions.close).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("Workspace preferences were saved. Could not save shortcuts.");
    expect(readShortcuts().refreshWorkspace?.key).toBe("F8");
    await click("Save");
    expect(actions.update).toHaveBeenCalledTimes(1);
    expect(readShortcuts()).toEqual({});
    expect(actions.close).toHaveBeenCalledWith(false);
  } finally {
    remove.mockRestore();
  }
});
