// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { installAppZoom } from "./app-zoom";

const zoom = vi.fn(async (_factor: number) => {});
let dispose: () => void;

afterEach(() => {
  dispose();
  zoom.mockClear();
  localStorage.clear();
});

function press(key: string, options: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, ctrlKey: true, cancelable: true, bubbles: true, ...options });
  document.body.dispatchEvent(event);
  return event.defaultPrevented;
}

it("scales the whole view, restores zoom on reopen and accepts shifted plus", () => {
  dispose = installAppZoom(zoom);
  expect(press("-")).toBe(true);
  expect(zoom).toHaveBeenLastCalledWith(0.9);
  dispose();
  zoom.mockClear();
  dispose = installAppZoom(zoom);
  expect(zoom).toHaveBeenCalledWith(0.9);
  expect(press("+", { shiftKey: true })).toBe(true);
  expect(zoom).toHaveBeenLastCalledWith(1);
  press("=");
  expect(zoom).toHaveBeenLastCalledWith(1.1);
});

it("leaves Workspace, typing, AltGr and composition alone and bounds repeated zoom", () => {
  dispose = installAppZoom(zoom);
  expect(press("0")).toBe(false);
  expect(press("-", { ctrlKey: false })).toBe(false);
  expect(press("+", { altKey: true })).toBe(false);
  expect(press("=", { isComposing: true })).toBe(false);
  expect(zoom).not.toHaveBeenCalled();
  for (let i = 0; i < 20; i++) press("-");
  expect(zoom).toHaveBeenLastCalledWith(0.5);
  for (let i = 0; i < 20; i++) press("+");
  expect(zoom).toHaveBeenLastCalledWith(2);
});
