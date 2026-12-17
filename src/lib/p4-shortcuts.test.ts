// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { parseP4Shortcuts, readShortcuts, saveShortcuts } from "./p4-shortcuts";

afterEach(() => saveShortcuts(null));

it.each([
  '<Shortcut command="Pending" key="bad"/>',
  '<Shortcut command="Refresh All" key="F9"/>',
])("rejects mixed imports atomically with %s", entry => {
  saveShortcuts('<Shortcut command="Pending" key="Ctrl+Alt+1"/>');
  const before = readShortcuts();
  const xml = '<Shortcut command="Refresh" key="F8"/>';
  expect(() => saveShortcuts(xml + entry)).toThrow();
  expect(readShortcuts()).toEqual(before);
  expect(saveShortcuts(xml + '<Shortcut command="Unknown" key="bad"/>')).toBe(1);
});

it("uses defaults for a P4V settings file with no overrides", () => {
  expect(parseP4Shortcuts('<?xml version="1.0" encoding="UTF-8"?>\n<!--perforce-xml-version=1.0-->')).toEqual({});
});

it("imports recognized commands and preserves the last profile on conflicts", () => {
  expect(saveShortcuts('<Shortcut command="View Pending Changelists" shortcut="Ctrl+Alt+1"/>')).toBe(1);
  expect(() => saveShortcuts('<Shortcut command="Pending" shortcut="Ctrl+2"/>')).toThrow();
  expect(readShortcuts().viewChanges).toMatchObject({ key: "1", alt: true, mod: true });
  expect(() => parseP4Shortcuts('<!DOCTYPE shortcuts><Shortcut command="Refresh" key="F8"/>')).toThrow();
  expect(() => parseP4Shortcuts('<Shortcut command="Submit" shortcut="F8"/>')).toThrow();
  saveShortcuts(null);
  expect(readShortcuts()).toEqual({});
});
