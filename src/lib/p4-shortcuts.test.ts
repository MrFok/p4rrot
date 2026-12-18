// @vitest-environment jsdom
import { afterEach, expect, it } from "vitest";
import { parseP4Shortcuts, readShortcuts, ReservedShortcut, saveShortcuts, setShortcut, ShortcutConflict } from "./p4-shortcuts";
import { shortcutCombos } from "./shortcuts";

afterEach(() => saveShortcuts(null));

it("preserves compatible overrides and the original reserved binding across unrelated edits", () => {
  const saved = { viewChanges: "Ctrl+F", refreshWorkspace: "F8" };
  localStorage.setItem("p4rrot.shortcuts", JSON.stringify(saved));
  expect(shortcutCombos(readShortcuts(), "viewChanges")).toEqual([{ key: "1", mod: true }]);
  expect(readShortcuts().refreshWorkspace?.key).toBe("F8");
  setShortcut("palette", { key: "F9" });
  expect(JSON.parse(localStorage.getItem("p4rrot.shortcuts")!)).toEqual({ ...saved, palette: "F9" });
  setShortcut("viewChanges", { key: "F10" });
  expect(readShortcuts().viewChanges?.key).toBe("F10");
});

it("does not reclaim a legacy override when a reserved key frees a default", () => {
  localStorage.setItem("p4rrot.shortcuts", JSON.stringify({ viewChanges: "F2", viewHistory: "Ctrl+1" }));
  expect(shortcutCombos(readShortcuts(), "viewChanges")).toEqual([]);
  expect(readShortcuts().viewHistory).toMatchObject({ key: "1", mod: true });
  expect(() => setShortcut("viewChanges", null)).toThrow(ShortcutConflict);
  setShortcut("viewHistory", null);
  expect(shortcutCombos(readShortcuts(), "viewChanges")).toEqual([{ key: "1", mod: true }]);
});

it("keeps existing Ctrl+D assignments until the chord is freed", () => {
  const saved = JSON.stringify({ checkout: "Ctrl+D", refreshWorkspace: "F8" });
  localStorage.setItem("p4rrot.shortcuts", saved);
  expect(shortcutCombos(readShortcuts(), "diff")).toEqual([]);
  expect(localStorage.getItem("p4rrot.shortcuts")).toBe(saved);
  setShortcut("palette", { key: "F9" });
  expect(readShortcuts().checkout).toMatchObject({ key: "D", mod: true });
  setShortcut("checkout", null);
  expect(shortcutCombos(readShortcuts(), "diff")).toEqual([{ key: "d", mod: true }]);
  expect(readShortcuts().refreshWorkspace?.key).toBe("F8");
});

it("lets an imported diff binding free Ctrl+D and rejects conflicting restores", () => {
  expect(() => setShortcut("checkout", { key: "d", mod: true })).toThrow(ShortcutConflict);
  saveShortcuts('<Shortcut command="Diff" key="F9"/><Shortcut command="Refresh" key="Ctrl+D"/>');
  expect(() => setShortcut("diff", null)).toThrow(ShortcutConflict);
  expect(readShortcuts().diff?.key).toBe("F9");
});

it("checks alternate defaults, imported swaps and per-command restores atomically", () => {
  setShortcut("checkout", { key: "F8" });
  expect(() => setShortcut("checkout", { key: "r", mod: true, alt: true })).toThrow(ShortcutConflict);
  expect(() => saveShortcuts("")).toThrow();
  expect(() => saveShortcuts('<Shortcut command="Pending" key="Cmd+F"/>')).toThrow(ReservedShortcut);
  expect(() => setShortcut("checkout", { key: "F2" })).toThrow(ReservedShortcut);
  expect(() => saveShortcuts('<Shortcut command="Refresh" key="Shift+Cmd+F"/>')).toThrow(ShortcutConflict);
  expect(readShortcuts().checkout?.key).toBe("F8");
  saveShortcuts('<Shortcut command="Pending" key="Ctrl+2"/><Shortcut command="Submitted" key="Cmd+1"/>');
  expect(readShortcuts().checkout).toBeUndefined();
  expect(() => setShortcut("viewChanges", null)).toThrow(ShortcutConflict);
  expect(readShortcuts().viewChanges?.key).toBe("2");
});

it("ignores conflicting stored profiles without overwriting the stored value", () => {
  const value = JSON.stringify({ viewChanges: "Ctrl+2", refreshWorkspace: "F8" });
  localStorage.setItem("p4rrot.shortcuts", value);
  expect(readShortcuts()).toEqual({});
  expect(localStorage.getItem("p4rrot.shortcuts")).toBe(value);
});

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
