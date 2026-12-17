import { formatCombo, SHORTCUTS, type KeyCombo, type ShortcutId } from "./shortcuts";

const actions = new Map<string, ShortcutId>([
  ["pending", "viewChanges"], ["pendingchangelist", "viewChanges"], ["pendingchangelists", "viewChanges"],
  ["submitted", "viewHistory"], ["submittedchangelists", "viewHistory"],
  ["depot", "depotTree"], ["depottree", "depotTree"], ["workspace", "workspaceTree"],
  ["workspacetree", "workspaceTree"], ["workspaces", "workspaces"], ["streams", "streams"],
  ["refresh", "refreshWorkspace"], ["refreshall", "refreshWorkspace"],
]);
const storageKey = "p4rrot.shortcuts";
const changed = new EventTarget();

export function watchShortcuts(listener: () => void) {
  changed.addEventListener("change", listener);
  return () => changed.removeEventListener("change", listener);
}

function parseCombo(value: string): KeyCombo | null {
  const match = /^(?:(Ctrl|Cmd)\+)?(Alt\+)?(Shift\+)?([0-9A-Z]|F(?:[1-9]|1[0-2]))$/i.exec(value.trim());
  if (!match || (!match[1] && !/^F\d/i.test(match[4]))) return null;
  return { key: match[4].toUpperCase(), mod: !!match[1], alt: !!match[2], shift: !!match[3] };
}

export function parseP4Shortcuts(xml: string) {
  if (xml.length > 512_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error("Invalid shortcut file");
  const body = xml.replace(/<\?xml[^?]*\?>|<!--[^]*?-->/g, "").trim();
  const profile: Partial<Record<ShortcutId, KeyCombo>> = {};
  if (!body && xml.includes("perforce-xml-version")) return profile;
  const document = new DOMParser().parseFromString("<settings>" + body + "</settings>", "application/xml");
  if (!body || document.querySelector("parsererror")) throw new Error("Invalid XML");
  for (const node of document.querySelectorAll("*")) {
    const name = node.getAttribute("command") ?? node.getAttribute("varName") ?? node.getAttribute("name");
    if (!name) continue;
    const id = actions.get(name.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^(?:action|view)/, ""));
    if (!id) continue;
    const value = node.getAttribute("shortcut") ?? node.getAttribute("key") ?? node.getAttribute("value") ?? node.textContent;
    const combo = parseCombo(value ?? "");
    if (!combo || profile[id]) throw new Error("Invalid or duplicate shortcut");
    profile[id] = combo;
  }
  if (!Object.keys(profile).length) throw new Error("No supported shortcut entries");
  const used = new Set<string>();
  for (const [id, combos] of Object.entries(SHORTCUTS)) {
    const custom = profile[id as ShortcutId];
    for (const combo of custom ? [custom] : combos) {
      const key = formatCombo(combo, false);
      if (used.has(key)) throw new Error("Conflicting shortcuts");
      used.add(key);
    }
  }
  return profile;
}

export function saveShortcuts(xml: string | null) {
  const profile = xml ? parseP4Shortcuts(xml) : {};
  const pairs = Object.entries(profile).map(([id, combo]) => [id, formatCombo(combo, false)]);
  if (pairs.length) localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(pairs)));
  else localStorage.removeItem(storageKey);
  changed.dispatchEvent(new Event("change"));
  return pairs.length;
}

export function readShortcuts(): Partial<Record<ShortcutId, KeyCombo>> {
  const result: Partial<Record<ShortcutId, KeyCombo>> = {};
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) ?? "{}");
    for (const id of actions.values()) {
      const combo = typeof data?.[id] === "string" && parseCombo(data[id]);
      if (combo) result[id] = combo;
    }
  } catch {
    return {};
  }
  return result;
}
