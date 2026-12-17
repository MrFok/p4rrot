// @vitest-environment jsdom
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FileStatusIcon } from "./file-status-icon";
import { ChangeBadge } from "./change-badge";
import { PendingFiles } from "./p4-pending-files";
import "@/i18n";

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

it("shows concurrent pending states from legacy details", () => {
  const file = { depotPath: "//depot/a", action: "edit", status: "conflict", shelved: true,
    detail: "Needs resolve\nNot latest\nOpened by a\nLocked by b" };
  const html = renderToStaticMarkup(<TooltipProvider><PendingFiles files={[file]} changeId="1"
    selectedPath={null} selectedShelved={false} picked={new Set()} className=""
    onSelect={() => {}} onPointerDown={() => {}} /></TooltipProvider>);
  for (const label of ["Needs resolve", "Not latest", "Opened by another user", "Locked by another user", "Shelved"]) {
    expect(html).toContain(`aria-label="${label}"`);
  }
});
