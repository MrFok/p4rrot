import { expect, it } from "vitest";
import { groupByIssue } from "./change-groups";

it("keeps each changelist once under its first CR in workspace order", () => {
  const changes = ["default", "[CR-402] first", "Also APP9-11", "CR-402 and APP9-11", "unrelated"].map(description => ({ description }));
  expect(groupByIssue(changes)).toEqual([
    { key: "CR-402", changes: [changes[1], changes[3]] },
    { key: "APP9-11", changes: [changes[2]] },
    { key: null, changes: [changes[0], changes[4]] },
  ]);
});

it("does not interpret dates, incomplete keys or zero as CR numbers", () => {
  const changes = [{ description: "2026-01-02 PRE-0 pre-42" }];
  expect(groupByIssue(changes)).toEqual([{ key: null, changes }]);
  expect(groupByIssue([])).toEqual([]);
});
