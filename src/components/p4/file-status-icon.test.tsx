// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FileStatusIcon } from "./file-status-icon";
import { ChangeBadge } from "./change-badge";
import { PendingFiles } from "./p4-pending-files";
import "@/i18n";

it.each([
  ["edit", "edit", "Checked out for edit", "text-status-edit"],
  ["add", "", "Marked for add", "text-diff-add"],
  ["move/add", "", "Marked for add", "text-diff-add"],
  ["delete", "delete", "Marked for delete", "text-diff-del"],
  ["move/delete", "conflict", "Marked for delete", "text-diff-del"],
])("keeps the %s action visible on a selected Pending file alongside its revision", (action, status, label, color) => {
  const file = { depotPath: "//depot/file.ts", action, status, detail: "", shelved: false,
    openedForEdit: action === "edit", haveRev: 3, headRev: 3 };
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<TooltipProvider><PendingFiles files={[file]} changeId="1"
    selectedPath={file.depotPath} selectedShelved={false} picked={new Set()} className=""
    onSelect={() => {}} onPointerDown={() => {}} /></TooltipProvider>);
  const row = host.querySelector('button[aria-pressed="true"].p4-selected-row')!;
  const name = row.querySelector(".truncate")!;
  expect(name.textContent).toBe("file.ts");
  expect(name.classList.contains(color)).toBe(true);
  expect(name.nextElementSibling?.textContent).toBe("#3/3");
  const icons = row.querySelectorAll(`[role="img"][aria-label="${label}"]`);
  expect(icons).toHaveLength(1);
  expect(icons[0].querySelector(`svg.${color}[aria-hidden="true"]`)).not.toBeNull();
  if (status === "conflict") expect(row.querySelector('[aria-label="Needs resolve"]')).not.toBeNull();
});

it("keeps a clean checkout neutral even when the pending action is edit", () => {
  const file = { depotPath: "//depot/a", action: "edit", status: "clean", openedForEdit: true, detail: "", shelved: false };
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<TooltipProvider><PendingFiles files={[file]} changeId="1"
    selectedPath={null} selectedShelved={false} picked={new Set()} className=""
    onSelect={() => {}} onPointerDown={() => {}} /></TooltipProvider>);
  expect(host.querySelector('[aria-label="Checked out, no changes"]')).not.toBeNull();
  expect(host.querySelector('.text-status-edit, [aria-label="Checked out for edit"]')).toBeNull();
});

it("distinguishes open and locked files and preserves concurrent flags", () => {
  const open = renderToStaticMarkup(<FileStatusIcon status="other" />);
  expect(open).toContain("Opened by another user");
  expect(open).not.toContain("Locked by another user");
  const locked = renderToStaticMarkup(<FileStatusIcon status="other" otherLock />);
  expect(locked).toContain("Locked by another user");
  expect(locked).not.toContain("Opened by another user");
  const change = renderToStaticMarkup(<TooltipProvider><ChangeBadge id="1" otherOpen ourLock stale /></TooltipProvider>);
  for (const label of ["Opened by another user", "Locked by you", "Not latest"]) expect(change).toContain(label);
});

it("never labels a shelf with the workspace revision of the same open file", () => {
  const file = { depotPath: "//depot/a", action: "edit", status: "edit", detail: "",
    rev: "42", haveRev: 2, headRev: 5, shelved: false };
  const host = document.createElement("div");
  host.innerHTML = renderToStaticMarkup(<TooltipProvider><PendingFiles files={[file, { ...file, shelved: true }]}
    changeId="1" selectedPath={null} selectedShelved={false} picked={new Set()} className=""
    onSelect={() => {}} onPointerDown={() => {}} /></TooltipProvider>);
  const [opened, shelf] = host.querySelectorAll("button");
  expect(opened.textContent).toContain("#2/5");
  expect(shelf.textContent).toBe("a#42");
  expect(shelf.querySelector('[aria-label="Revision 42"]')).not.toBeNull();
  expect(shelf.querySelector('[aria-label="Shelved"]')).not.toBeNull();
});

it("shows concurrent pending states from legacy details", () => {
  const file = { depotPath: "//depot/a", action: "edit", status: "conflict", shelved: true,
    detail: "Needs resolve\nNot latest\nOpened by a\nLocked by b" };
  const html = renderToStaticMarkup(<TooltipProvider><PendingFiles files={[file]} changeId="1"
    selectedPath={null} selectedShelved={false} picked={new Set()} className=""
    onSelect={() => {}} onPointerDown={() => {}} /></TooltipProvider>);
  for (const label of ["Checked out for edit", "Needs resolve", "Not latest", "Opened by another user", "Locked by another user", "Shelved"]) {
    expect(html).toContain(`aria-label="${label}"`);
  }
});
