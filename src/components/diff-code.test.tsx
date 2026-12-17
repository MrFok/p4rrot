// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLanguagePreference } from "@/i18n";
import { DiffCode } from "./diff-code";

let root: Root, container: HTMLDivElement;
const diff = {
  path: "a.txt", oldPath: null, binary: false, truncated: true,
  lines: Array.from({ length: 35 }, (_, i) => ({
    kind: i === 0 || i === 34 ? "add" : "context", content: "line-" + i, oldLineno: i, newLineno: i,
  })),
};
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "getClientRects").mockReturnValue([{}] as unknown as DOMRectList);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function key(target: EventTarget, key = "ArrowDown") {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, altKey: true });
  await act(async () => { target.dispatchEvent(event); });
  return event.defaultPrevented;
}

it("navigates aligned hunks across view switches and continues at file boundaries", async () => {
  const next = vi.fn(), prev = vi.fn();
  const render = (compact: boolean) => act(async () => root.render(
    <DiffCode diff={diff} compact={compact} onNextFile={next} onPrevFile={prev} leftLabel="#4" rightLabel="#7" />
  ));
  await render(true);
  const viewport = container.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  viewport.scrollTo = vi.fn((options: ScrollToOptions) => { viewport.scrollTop = options.top ?? 0; }) as typeof viewport.scrollTo;
  expect(container.textContent).toContain("#4");
  expect(container.textContent).toContain("#7");
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("incomplete");
  await key(document.body, "ArrowUp");
  expect(prev).toHaveBeenCalledOnce();
  expect(container.textContent).not.toContain("line-12");
  await act(async () => container.querySelector<HTMLButtonElement>("pre button")!.click());
  expect(container.textContent).toContain("line-12");
  expect(container.textContent).not.toContain("line-29");
  await key(document.body);
  expect(container.textContent).toContain("Hunk 2 of 2");
  await render(false);
  expect(container.querySelector('[data-slot="scroll-area-viewport"]')?.scrollTop).toBe(34 * 20);
  await render(true);
  expect(container.textContent).toContain("Hunk 2 of 2");
  await key(document.body);
  expect(next).toHaveBeenCalledOnce();
});

it("ignores input, menus, other dialogs and ambiguous review scopes", async () => {
  const view = <DiffCode diff={diff} compact />;
  await act(async () => root.render(<>{view}<input /></>));
  const input = container.querySelector("input")!;
  input.focus();
  expect(await key(input)).toBe(false);
  input.blur();
  for (const overlay of [<div role="menu" />, <div role="dialog" />, view]) {
    await act(async () => root.render(<>{view}{overlay}</>));
    expect(await key(document.body)).toBe(false);
    expect(container.textContent).not.toContain("Hunk 2 of 2");
  }
});
