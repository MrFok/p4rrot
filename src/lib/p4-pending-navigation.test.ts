import { expect, it, vi } from "vitest";
import { findChangelist } from "./p4-navigation";
import { pendingGroups } from "./change-groups";
import type { P4Changelist } from "@/types/p4";

const change: P4Changelist = {
  id: "123", description: "AB-42 Fix settings", status: "pending", time: 0, client: "", user: "", shelved: false,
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

it.each([true, false])("filters pending locally with grouping %s", grouped => {
  const fetch = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error());
  try {
    const changes = [change, { ...change, id: "1234", description: "Other", files: [] }];
    for (const term of ["ab-42", "#123", "settings", "//depot/app", "/work/app"]) {
      expect(pendingGroups(changes, term, grouped)).toEqual([{ key: grouped ? "AB-42" : null, changes: [change] }]);
    }
    expect(pendingGroups(changes, "missing", grouped)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  } finally {
    fetch.mockRestore();
  }
});
