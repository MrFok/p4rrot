// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguagePreference } from "@/i18n";

const actions = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn(), error: vi.fn() }));
const prefs = { editorId: "vscode", diffSplit: true };
vi.mock("@/lib/git", () => ({ gitApi: { listEditors: actions.list } }));
vi.mock("@/lib/desktop-platform", () => ({ desktopPlatform: () => "windows" }));
vi.mock("@/state/repository-error", () => ({ reportError: actions.error }));
vi.mock("@/state/workspace-context", () => ({
  useWorkspacePick: () => ({ prefs, prefsReady: true, updatePrefs: actions.update }),
}));

let root: Root, container: HTMLDivElement;
let EditorPicker: typeof import("./editor-picker").EditorPicker;
beforeEach(async () => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  setLanguagePreference("en");
  EditorPicker = (await import("./editor-picker")).EditorPicker;
  actions.list.mockResolvedValue([
    { id: "system", name: "System default app", available: true },
    { id: "vscode", name: "Visual Studio Code", available: true },
    { id: "cursor", name: "Cursor", available: false },
    { id: "zed", name: "Zed", available: true },
  ]);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

async function expand(index = 0) {
  const trigger = container.querySelectorAll("button[aria-haspopup=menu]")[index];
  await act(async () => {
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

function item(label: string) {
  return [...document.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
    .find(element => element.textContent === label)!;
}

it("shares discovery across diff rows and opens only the chosen document after saving", async () => {
  const first = vi.fn(), second = vi.fn();
  await act(async () => root.render(<TooltipProvider>
    <EditorPicker compact open={first} />
    <EditorPicker compact open={second} />
  </TooltipProvider>));
  await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Open in editor"]')!.click());
  expect(first).toHaveBeenCalledExactlyOnceWith("vscode");
  expect(actions.list).not.toHaveBeenCalled();

  await expand();
  expect([...document.querySelectorAll('[role^="menuitem"]')].map(node => node.textContent))
    .toEqual(["VS Code", "Zed", "System default app"]);
  expect(document.querySelector('[role="separator"]')).toBeNull();
  expect(item("VS Code").getAttribute("aria-checked")).toBe("true");
  await act(async () => item("VS Code").click());
  expect(first).toHaveBeenCalledTimes(2);
  expect(first).toHaveBeenLastCalledWith("vscode");
  expect(actions.update).not.toHaveBeenCalled();

  await expand(1);
  expect(actions.list).toHaveBeenCalledOnce();
  let save!: (prefs: { editorId: string }) => void;
  actions.update.mockReturnValue(new Promise(resolve => { save = resolve; }));
  await act(async () => item("Zed").click());
  expect(actions.update).toHaveBeenCalledExactlyOnceWith({ ...prefs, editorId: "zed" });
  expect(second).not.toHaveBeenCalled();
  await act(async () => save({ editorId: "zed" }));
  expect(second).toHaveBeenCalledExactlyOnceWith("zed");
});

it("retries failed discovery, keeps reveal independent, and stops on a failed save", async () => {
  const open = vi.fn(), reveal = vi.fn();
  actions.list.mockRejectedValueOnce(new Error("Discovery failed"));
  await act(async () => root.render(<TooltipProvider><EditorPicker open={open} reveal={reveal} /></TooltipProvider>));
  await expand();
  expect(actions.error).toHaveBeenCalledOnce();
  await act(async () => item("File Explorer").click());
  expect(reveal).toHaveBeenCalledOnce();
  expect(actions.update).not.toHaveBeenCalled();

  await expand();
  expect(actions.list).toHaveBeenCalledTimes(2);
  const failure = new Error("Save failed");
  actions.update.mockRejectedValueOnce(failure);
  await act(async () => item("Zed").click());
  expect(actions.error).toHaveBeenLastCalledWith(failure);
  expect(open).not.toHaveBeenCalled();
});
