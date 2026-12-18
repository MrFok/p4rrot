import { expect, it, vi } from "vitest";
import { findChangelist } from "./p4-navigation";
import { filterPendingChanges } from "./p4-pending-filter";
import type { P4Changelist } from "@/types/p4";

const change: P4Changelist = {
  id: "123", description: "AB-42 Fix settings", status: "pending", time: 0, client: "", user: "sam", shelved: false,
  files: [{ depotPath: "//depot/app.ts", localPath: "/work/app.ts", action: "edit", rev: "1", shelved: false, binary: false, status: "", detail: "" }],
};

it.each(["123", "#123"])("prefers loaded pending over exact submitted lookup for %s", async input => {
  const submitted = { ...change, status: "submitted" };
  const lookup = vi.fn().mockResolvedValue({ changes: [submitted] });
  expect(await findChangelist(input, [change], lookup)).toEqual({ view: "pending", change });
  expect(lookup).not.toHaveBeenCalled();
  expect(await findChangelist(input, [], lookup)).toEqual({ view: "submitted", change: submitted });
  expect(lookup).toHaveBeenCalledWith("123");
});

it("rejects invalid numbers locally and handles missing and failed lookups", async () => {
  const lookup = vi.fn().mockResolvedValue({ changes: [change] });
  for (const input of ["", "#0", "-1", "1.2", "#12x", "##123", "1e3"]) {
    expect(await findChangelist(input, [], lookup)).toBe("invalidChange");
  }
  expect(lookup).not.toHaveBeenCalled();
  expect(await findChangelist("12", [], lookup)).toBe("missingChange");
  expect(await findChangelist("12", [], lookup.mockRejectedValueOnce(new Error()))).toBe("lookupFailed");
});

it("filters pending rows locally in workspace order, including loaded shelves", () => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error());
  try {
    const other = { ...change, id: "1234", user: "lee", description: "Other", files: [], shelved: true };
    const changes = [other, change];
    for (const term of ["ab-42", "#123", " SAM ", "settings", "//depot/app", "/work/app"]) {
      expect(filterPendingChanges(changes, term)).toEqual([change]);
    }
    expect(filterPendingChanges(changes, "123")).toEqual(changes);
    expect(filterPendingChanges(changes, "missing")).toEqual([]);
    const unnamed = { ...change, user: "" };
    const local = { ...unnamed, id: "default" };
    expect(filterPendingChanges([unnamed, local], "lee", undefined, "lee")).toEqual([local]);
    const shelf = { ...change.files[0], depotPath: "//depot/saved.ts", shelved: true };
    expect(filterPendingChanges(changes, "saved.ts", id => id === other.id ? [shelf] : [])).toEqual([other]);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
  }
});
