// @vitest-environment jsdom
import { expect, it } from "vitest";
import { collapseSelection, existingShelves } from "./p4-pending";
import { rowKey } from "./p4-pending-files";

it("limits overwrite confirmation to selected numbered changes with shelves", () => {
  const changes = ["1", "2", "3", "default"].map(id => ({ id, shelved: id !== "2" }));
  expect(existingShelves(changes, ["1", "1", "2", "default"].map(change => ({ change })))).toEqual(["1"]);
  expect(existingShelves(changes, [{ change: "2" }])).toEqual([]);
});

it("drops opened and shelved picks and anchors only for the collapsed change", () => {
  const key = (change: string, shelved: boolean) => rowKey({ change, path: "//depot/file", shelved });
  const kept = key("12", false);
  const picked = new Set([key("1", false), key("1", true), kept]);
  for (const anchor of picked) {
    expect(collapseSelection("1", picked, anchor)).toEqual({ picked: new Set([kept]), anchor: anchor === kept ? kept : null });
  }
});
