import { formatCombo, parseCombo, shortcutCombos, shortcutIds, type KeyCombo, type ShortcutId, type ShortcutProfile } from "./shortcuts";

const actions = new Map<string, ShortcutId>([
  ["pending", "viewChanges"], ["pendingchangelist", "viewChanges"], ["pendingchangelists", "viewChanges"],
  ["submitted", "viewHistory"], ["submittedchangelists", "viewHistory"],
  ["depot", "depotTree"], ["depottree", "depotTree"], ["workspace", "workspaceTree"],
  ["workspacetree", "workspaceTree"], ["workspaces", "workspaces"], ["streams", "streams"],
  ["refresh", "refreshWorkspace"], ["refreshall", "refreshWorkspace"],
  ["diff", "diff"],
]);
const storageKey = "p4rrot.shortcuts";
export const shortcutFileLimit = 512_000;
const changed = new EventTarget();

export function watchShortcuts(listener: () => void) {
  changed.addEventListener("change", listener);
  return () => changed.removeEventListener("change", listener);
}

export class ShortcutConflict extends Error {
  constructor(readonly combo: KeyCombo, readonly first: ShortcutId, readonly second: ShortcutId) {
    super("Conflicting shortcuts");
  }
}

export class ReservedShortcut extends Error {
  constructor(readonly combo: KeyCombo) {
    super("Reserved shortcut");
  }
}

const reserved = new Set(["F2", "Ctrl+F", "F3", "Shift+F3"]);

function validate(profile: ShortcutProfile) {
  const used = new Map<string, ShortcutId>();
  for (const id of shortcutIds) {
    for (const combo of shortcutCombos(profile, id)) {
      const chord = formatCombo(combo, false);
      if (reserved.has(chord)) throw new ReservedShortcut(combo);
      const owner = used.get(chord);
      if (owner) throw new ShortcutConflict(combo, owner, id);
      used.set(chord, id);
    }
  }
  return profile;
}

export function parseP4Shortcuts(xml: string) {
  if (xml.length > shortcutFileLimit || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Invalid shortcut file");
  const body = xml.replace(/<\?xml[^?]*\?>|<!--[^]*?-->/g, "").trim();
  const profile: ShortcutProfile = {};
  if (!body && /<!--\s*perforce-xml-version\s*=\s*1\.0\s*-->/.test(xml)) return profile;
  const document = new DOMParser().parseFromString("<settings>" + body + "</settings>", "application/xml");
  if (!body || document.querySelector("parsererror")) throw new Error("Invalid XML");
  for (const node of document.querySelectorAll("*")) {
    const name = node.getAttribute("command") ?? node.getAttribute("varName") ?? node.getAttribute("name");
    if (!name) continue;
    const id = actions.get(name.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^action/, "").replace(/^view/, ""));
    if (!id) continue;
    const value = node.getAttribute("shortcut") ?? node.getAttribute("key") ?? node.getAttribute("value") ?? node.textContent;
    const combo = parseCombo(value ?? "");
    if (!combo || profile[id]) throw new Error("Invalid or duplicate shortcut");
    profile[id] = combo;
  }
  if (!Object.keys(profile).length) throw new Error("No supported shortcut entries");
  return validate(profile);
}

function writeShortcuts(profile: ShortcutProfile) {
  const pairs = Object.entries(profile).flatMap(([id, combo]) => combo ? [[id, formatCombo(combo, false)]] : []);
  if (pairs.length) localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(pairs)));
  else localStorage.removeItem(storageKey);
  changed.dispatchEvent(new Event("change"));
  return pairs.length;
}

export function saveShortcuts(xml: string | null) {
  return writeShortcuts(xml === null ? {} : parseP4Shortcuts(xml));
}

export function setShortcut(id: ShortcutId, combo: KeyCombo | null) {
  saveShortcutSettings(editShortcut(readShortcutSettings(), id, combo));
}

export function saveShortcutSettings({ bindings, rejected }: ShortcutSettings) {
  writeShortcuts({ ...validate(bindings), ...rejected });
}

export function editShortcut(settings: ShortcutSettings, id: ShortcutId, combo: KeyCombo | null): ShortcutSettings {
  const profile = { ...settings.bindings };
  const rejected = { ...settings.rejected };
  delete rejected[id];
  if (combo === null) delete profile[id];
  else {
    const parsed = parseCombo(formatCombo(combo, false));
    if (!parsed) throw new Error("Invalid shortcut");
    profile[id] = parsed;
  }
  return resolveDefaults(validate(profile), rejected);
}

export function readShortcuts(): ShortcutProfile {
  return readShortcutSettings().bindings;
}

export type ShortcutSettings = {
  bindings: ShortcutProfile;
  rejected: Partial<Record<ShortcutId, KeyCombo>>;
};

function resolveDefaults(bindings: ShortcutProfile, rejected: ShortcutSettings["rejected"]): ShortcutSettings {
  // Older profiles may already own a newly introduced or restored default.
  const assigned = new Set(Object.values(bindings).flatMap(combo => combo ? [formatCombo(combo, false)] : []));
  for (const id of shortcutIds) {
    if (bindings[id] || (id !== "diff" && !rejected[id])) continue;
    delete bindings[id];
    if (shortcutCombos({}, id).some(combo => assigned.has(formatCombo(combo, false)))) bindings[id] = null;
  }
  return { bindings, rejected };
}

export function readShortcutSettings(): ShortcutSettings {
  const bindings: ShortcutProfile = {};
  const rejected: ShortcutSettings["rejected"] = {};
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    for (const id of shortcutIds) {
      if (!Object.prototype.hasOwnProperty.call(data, id)) continue;
      const combo = typeof data[id] === "string" && parseCombo(data[id]);
      if (!combo) return { bindings: {}, rejected: {} };
      const chord = formatCombo(combo, false);
      if (reserved.has(chord)) rejected[id] = combo;
      else bindings[id] = combo;
    }
    const settings = resolveDefaults(bindings, rejected);
    validate(settings.bindings);
    return settings;
  } catch {
    return { bindings: {}, rejected: {} };
  }
}
