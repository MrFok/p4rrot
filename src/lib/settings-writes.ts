import type { AppPrefs } from "@/types/git";

export function createSettingsDraft(initial: AppPrefs) {
  let base = initial;
  let edits: Partial<AppPrefs> = {};

  function snapshot() {
    return { prefs: { ...base, ...edits }, dirty: Object.keys(edits).length > 0 };
  }

  return {
    load(prefs: AppPrefs) {
      base = prefs;
      return snapshot();
    },
    stage(patch: Partial<AppPrefs>) {
      edits = { ...edits, ...patch };
      for (const key of Object.keys(patch) as (keyof AppPrefs)[]) {
        const value = edits[key];
        const previous = base[key];
        if (value === previous || (Array.isArray(value) && Array.isArray(previous)
          && value.length === previous.length && value.every((item, index) => item === previous[index]))) {
          delete edits[key];
        }
      }
      return snapshot();
    },
    async save(current: AppPrefs, write: (next: AppPrefs) => Promise<AppPrefs>) {
      if (!Object.keys(edits).length) return false;
      const latest = current === initial ? base : current;
      base = await write({ ...latest, ...edits });
      edits = {};
      return true;
    },
  };
}
