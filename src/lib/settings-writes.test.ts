import { expect, it, vi } from "vitest";
import { defaultPrefs } from "./prefs";
import { createSettingsDraft } from "./settings-writes";

it("retains edits across a settings reload and merges them with the latest workspace preferences", async () => {
  const draft = createSettingsDraft(defaultPrefs);
  draft.stage({ editorId: "code" });
  expect(draft.load({ ...defaultPrefs, p4RefreshMinutes: 15 })).toMatchObject({
    prefs: { editorId: "code", p4RefreshMinutes: 15 }, dirty: true,
  });
  draft.stage({ p4RefreshMinutes: 5 });
  const write = vi.fn(async prefs => prefs);
  await draft.save({ ...defaultPrefs, diffSplit: true }, write);
  expect(write).toHaveBeenCalledWith({ ...defaultPrefs, editorId: "code", p4RefreshMinutes: 5, diffSplit: true });
});

it("omits reverted edits and preserves changes for retry after a failed save", async () => {
  const draft = createSettingsDraft(defaultPrefs);
  const write = vi.fn(async prefs => prefs);
  draft.stage({ editorId: "code" });
  expect(draft.stage({ editorId: defaultPrefs.editorId }).dirty).toBe(false);
  await draft.save(defaultPrefs, write);
  expect(write).not.toHaveBeenCalled();
  draft.stage({ p4SyncFileLimit: 250 });
  write.mockRejectedValueOnce(new Error("Save unavailable"));
  await expect(draft.save(defaultPrefs, write)).rejects.toThrow("Save unavailable");
  await draft.save(defaultPrefs, write);
  expect(write).toHaveBeenLastCalledWith({ ...defaultPrefs, p4SyncFileLimit: 250 });
});
