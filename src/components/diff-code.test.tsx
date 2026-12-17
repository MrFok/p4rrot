// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLanguagePreference } from "@/i18n";
import { CodeFontContext } from "@/lib/code-font";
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

function control(label: string) {
  return container.querySelector<HTMLButtonElement>(`pre button[aria-label="${label}"]`)!;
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
  expect(container.textContent).toContain("31 unchanged lines hidden");
  const below = control("Expand 20 lines below");
  Object.defineProperty(viewport, "clientHeight", { value: 500 });
  below.focus();
  await act(async () => below.click());
  expect(container.textContent).toContain("line-12");
  expect(container.textContent).not.toContain("line-29");
  expect(viewport.scrollTop).toBe(0);
  expect(document.activeElement).toBe(control("Expand all 11 hidden lines"));
  await key(document.activeElement!);
  const lineHeight = parseFloat(viewport.querySelector("pre")!.style.lineHeight);
  expect(viewport.scrollTop).toBe(24 * lineHeight);
  expect(container.textContent).toContain("Hunk 2 of 2");
  await render(false);
  expect(container.querySelector('[data-slot="scroll-area-viewport"]')?.scrollTop).toBe(34 * lineHeight);
  await render(true);
  expect(container.textContent).toContain("Hunk 2 of 2");
  await key(document.body);
  expect(next).toHaveBeenCalledOnce();
});

it("reveals context above the lower change and keeps its offset with a custom font", async () => {
  const render = (file: typeof diff) => act(async () => root.render(
    <CodeFontContext.Provider value={{ codeFontFamily: "Consolas", codeFontSize: 17 }}>
      <DiffCode diff={file} compact />
    </CodeFontContext.Provider>
  ));
  await render(diff);
  const viewport = container.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  Object.assign(viewport, { scrollTo: ({ top }: ScrollToOptions) => { viewport.scrollTop = top ?? 0; } });
  viewport.scrollTop = 7;
  viewport.scrollLeft = 40;
  const above = control("Expand 20 lines above");
  above.focus();
  await act(async () => above.click());
  expect(viewport.scrollTop).toBe(7 + 20 * 25);
  expect(viewport.scrollLeft).toBe(40);
  expect(document.activeElement).toBe(viewport);
  expect(container.textContent).toContain("line-13");
  expect(container.textContent).not.toContain("line-12");
  expect(container.textContent).toContain("11 unchanged lines hidden");
  viewport.scrollTop = 0;
  const all = control("Expand all 11 hidden lines");
  all.focus();
  await act(async () => all.click());
  expect(container.textContent).toContain("line-12");
  expect(container.querySelector("pre button")).toBeNull();
  expect(document.activeElement).toBe(viewport);
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("truncated");
  await render({ ...diff, lines: diff.lines.slice(), truncated: false });
  expect(container.textContent).toContain("31 unchanged lines hidden");
  expect(container.querySelector('[role="alert"]')).toBeNull();
});

it("anchors the first change when a leading divider is replaced by its full range", async () => {
  await act(async () => root.render(<DiffCode compact diff={{ ...diff, lines: diff.lines.slice(1) }} />));
  const viewport = container.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]')!;
  Object.assign(viewport, { scrollTo: ({ top }: ScrollToOptions) => { viewport.scrollTop = top ?? 0; } });
  expect(control("Expand 20 lines below")).toBeNull();
  await act(async () => control("Expand all 32 hidden lines").click());
  expect(viewport.scrollTop).toBe(31 * parseFloat(viewport.querySelector("pre")!.style.lineHeight));
  expect(container.textContent).toContain("line-1");
  expect(container.querySelector("pre button")).toBeNull();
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
