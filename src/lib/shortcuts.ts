export interface KeyCombo {
  key: string;
  /** Ctrl, or Cmd on macOS. */
  mod?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export const SHORTCUTS = {
  palette: [{ key: "k", mod: true }, { key: "F1" }],
  openRepository: [{ key: "o", mod: true }],
  closeRepository: [{ key: "w", mod: true }],
  nextTab: [{ key: "Tab", mod: true }, { key: "PageDown", mod: true }],
  previousTab: [{ key: "Tab", mod: true, shift: true }, { key: "PageUp", mod: true }],
  depotTree: [{ key: "9", mod: true }],
  workspaceTree: [{ key: "0", mod: true }],
  workspaces: [{ key: "5", mod: true }],
  streams: [{ key: "7", mod: true }],
  refreshWorkspace: [{ key: "F5" }, { key: "r", mod: true, alt: true }],
  viewChanges: [{ key: "1", mod: true }],
  viewHistory: [{ key: "2", mod: true }],
  viewStash: [{ key: "3", mod: true }],
  viewFiles: [{ key: "4", mod: true }],
  checkout: [{ key: "e", mod: true }],
  diff: [{ key: "d", mod: true }],
  submitDialog: [{ key: "s", mod: true }],
  fetch: [{ key: "g", mod: true, shift: true }, { key: "f", mod: true, shift: true }],
  openInEditor: [{ key: "e", mod: true, shift: true }],
  openTerminal: [{ key: "`", mod: true }],
  settings: [{ key: ",", mod: true }],
} satisfies Record<string, KeyCombo[]>;

export type ShortcutId = keyof typeof SHORTCUTS;
export type ShortcutProfile = Partial<Record<ShortcutId, KeyCombo | null>>;
export const shortcutIds = Object.keys(SHORTCUTS) as ShortcutId[];

export function shortcutCombos(profile: ShortcutProfile, id: ShortcutId): KeyCombo[] {
  const override = profile[id];
  if (override === null) return [];
  return override ? [override] : SHORTCUTS[id];
}

export function isPlatformModifier(event: Pick<KeyboardEvent, "ctrlKey" | "metaKey">, mac = isMac) {
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

/** WebKit can report the IME confirmation key as 229 after isComposing resets. */
export function isComposingKey(event: Partial<Pick<KeyboardEvent, "isComposing" | "keyCode">>) {
  return event.isComposing === true || event.keyCode === 229;
}

type ShortcutEvent = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">
  & Partial<Pick<KeyboardEvent, "code" | "isComposing" | "keyCode">>;

function eventKey(event: ShortcutEvent) {
  if (event.shiftKey && event.code && /^Digit\d$/.test(event.code)) return event.code.slice(-1);
  return event.key;
}

export function matchesCombo(event: ShortcutEvent, combo: KeyCombo, mac = isMac) {
  if (isComposingKey(event)) return false;
  if (mac ? event.ctrlKey : event.metaKey) return false;
  const mod = isPlatformModifier(event, mac);
  return (
    eventKey(event).toLowerCase() === combo.key.toLowerCase() &&
    Boolean(combo.mod) === mod &&
    Boolean(combo.shift) === event.shiftKey &&
    Boolean(combo.alt) === event.altKey
  );
}

const isMac = typeof navigator !== "undefined" && /Mac/i.test(navigator.platform);

const namedKeys = ["Tab", "PageUp", "PageDown"];

export function parseCombo(value: string): KeyCombo | null {
  const parts = value.toUpperCase().split("+").map(part => part.trim());
  const token = parts.pop()!;
  const modifiers = new Set(parts.map(part => part === "CMD" ? "CTRL" : part));
  if (modifiers.size !== parts.length || [...modifiers].some(part => !["CTRL", "SHIFT", "ALT"].includes(part))) return null;
  const mod = modifiers.has("CTRL");
  const key = namedKeys.find(name => name.toUpperCase() === token) ?? token;
  if (!/^F(?:[1-9]|1[0-2])$/.test(key) && !(mod && (namedKeys.includes(key) || /^[A-Z0-9,`]$/.test(key)))) return null;
  return { key, mod, alt: modifiers.has("ALT"), shift: modifiers.has("SHIFT") };
}

export function recordedCombo(event: ShortcutEvent, mac = isMac): KeyCombo | null {
  if (isComposingKey(event) || (mac ? event.ctrlKey : event.metaKey)) return null;
  return parseCombo(formatCombo({
    key: eventKey(event), mod: isPlatformModifier(event, mac), shift: event.shiftKey, alt: event.altKey,
  }, false));
}

export function formatCombo(combo: KeyCombo, mac = isMac): string {
  const key = combo.key.length === 1 ? combo.key.toUpperCase() : combo.key;
  if (mac) return `${combo.mod ? "⌘" : ""}${combo.alt ? "⌥" : ""}${combo.shift ? "⇧" : ""}${key}`;
  return [combo.mod && "Ctrl", combo.alt && "Alt", combo.shift && "Shift", key].filter(Boolean).join("+");
}

export function isEditableTarget(target: EventTarget | null) {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  return target.isContentEditable || !!target.closest('input, textarea, select, [role="textbox"], [contenteditable]:not([contenteditable="false"])');
}
