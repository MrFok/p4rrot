// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CodeFontSettings } from "@/components/code-font-settings";
import { setLanguagePreference } from "@/i18n";
import { defaultPrefs } from "@/lib/prefs";
import type { AppPrefs } from "@/types/git";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

let root: Root;
let form: HTMLFormElement;
const save = vi.fn<(patch: Partial<AppPrefs>) => Promise<boolean>>();

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  setLanguagePreference("en");
  invoke.mockReset().mockResolvedValue(["Nova Mono", "Example", "Mono One", "Mono Two"]);
  save.mockReset().mockResolvedValue(true);
  form = document.createElement("form");
  document.body.append(form);
  root = createRoot(form);
});

afterEach(async () => {
  await act(async () => root.unmount());
  form.remove();
  vi.unstubAllGlobals();
});

async function render(codeFontFamily = "", codeFontSize = 13) {
  let prefs = { ...defaultPrefs, codeFontFamily, codeFontSize };
  function update() {
    root.render(<CodeFontSettings prefs={prefs} save={save} />);
  }
  save.mockImplementation(async patch => {
    prefs = { ...prefs, ...patch };
    update();
    return true;
  });
  await act(async () => update());
}

const trigger = () => form.querySelector<HTMLButtonElement>("#code-font-family")!;
const sample = () => form.querySelector("code")!.style;
const search = () => document.querySelector<HTMLInputElement>('[role="combobox"]')!;
const options = () => [...document.querySelectorAll<HTMLButtonElement>('[role="option"]')];
const active = () => document.getElementById(search().getAttribute("aria-activedescendant")!)!;

async function press(target: HTMLElement, key: string, isComposing = false) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, isComposing }));
  });
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

it("filters local family names, prioritizes prefixes and selects only on Enter", async () => {
  await render("Example", 16);
  expect(invoke).toHaveBeenCalledWith("list_font_families");
  await press(trigger(), "m");
  expect(document.activeElement).toBe(search());
  expect(search().value).toBe("m");
  expect(search().selectionStart).toBe(1);
  await type(search(), "MoNo");
  expect(options().map(option => option.textContent)).toEqual(["Mono One", "Mono Two", "Nova Mono", "Use “MoNo”"]);
  expect(active().textContent).toBe("Mono One");
  await press(search(), "ArrowDown");
  expect(active().textContent).toBe("Mono Two");
  const preview = document.querySelector<HTMLElement>('[role="dialog"] code')!;
  expect(preview.style.fontFamily).toContain("Mono Two");
  expect(preview.style.fontSize).toBe("16px");
  await press(search(), "Enter", true);
  expect(save).not.toHaveBeenCalled();
  await press(search(), "ArrowUp");
  await press(search(), "Enter");
  expect(save).toHaveBeenCalledExactlyOnceWith({ codeFontFamily: "Mono One" });
  expect(sample().fontFamily).toContain("Mono One");
  expect(sample().fontSize).toBe("16px");
  expect(search()).toBeNull();
});

it("keeps an explicit family when late discovery omits it and Escape cancels search", async () => {
  let resolve!: (names: string[]) => void;
  invoke.mockReturnValue(new Promise<string[]>(done => { resolve = done; }));
  await render("Prior Choice");
  await act(async () => trigger().click());
  const prefix = "\u793a";
  const family = prefix + "\u4f8b";
  await type(search(), prefix);
  await act(async () => resolve([family, family, `@${family}`, `${family};bad`]));
  expect(options().map(item => item.textContent)).toEqual([family, `Use “${prefix}”`]);
  await press(search(), "Escape");
  expect(search()).toBeNull();
  expect(trigger().textContent).toBe("Prior Choice");
  expect(sample().fontFamily).toContain("Prior Choice");
  expect(save).not.toHaveBeenCalled();
  await act(async () => trigger().click());
  expect(active().textContent).toBe("Prior Choice");
});

it("accepts custom drafts without enumeration and blocks invalid names without clearing the choice", async () => {
  invoke.mockRejectedValue(new Error("Unavailable"));
  await render("Prior Choice");
  await press(trigger(), "ArrowDown");
  await type(search(), " My Mono ");
  await press(search(), "Enter");
  expect(save).toHaveBeenCalledExactlyOnceWith({ codeFontFamily: "My Mono" });
  const custom = form.querySelector<HTMLInputElement>('[aria-label="Custom font family"]')!;
  await type(custom, "Bad; name");
  expect(form.checkValidity()).toBe(false);
  expect(custom.getAttribute("aria-invalid")).toBe("true");
  expect(sample().fontFamily).toContain("My Mono");
  expect(save).toHaveBeenCalledTimes(1);
  await type(custom, "My Mono 2");
  expect(form.checkValidity()).toBe(true);
  expect(save).toHaveBeenLastCalledWith({ codeFontFamily: "My Mono 2" });
  expect(sample().fontFamily).toContain("My Mono 2");
});

it("selects by pointer, changes size independently and resets both preferences", async () => {
  await render();
  await act(async () => trigger().click());
  await act(async () => options().find(option => option.textContent === "Example")!.click());
  expect(save).toHaveBeenLastCalledWith({ codeFontFamily: "Example" });
  await press(document.getElementById("code-font-size")!, "ArrowDown");
  const sizes = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
  await act(async () => sizes.find(item => item.textContent === "18px")!.click());
  expect(save).toHaveBeenLastCalledWith({ codeFontSize: 18 });
  expect(sample().fontSize).toBe("18px");
  expect(sample().fontFamily).toContain("Example");
  await act(async () => [...form.querySelectorAll("button")].find(item => item.textContent === "Reset")!.click());
  expect(save).toHaveBeenLastCalledWith({ codeFontFamily: "", codeFontSize: 13 });
  expect(trigger().textContent).toBe("Default monospace");
  expect(sample().fontSize).toBe("13px");
  expect(sample().fontFamily).not.toContain("Example");
});
