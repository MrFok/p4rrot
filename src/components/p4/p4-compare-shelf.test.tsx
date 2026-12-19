// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguagePreference, t } from "@/i18n";
import { defaultPrefs } from "@/lib/prefs";
import type { P4Connection, P4ShelfComparison } from "@/types/p4";
import { useShelfComparison } from "./p4-compare-shelf";

const connection = { root: "/workspace", client: "main", port: "example", user: "sam", server: "", charset: "", stream: null };
const path = "//depot/notes.txt";
const preview: P4ShelfComparison = { action: "edit", workspaceMissing: false, binary: false,
  shelf: "shelved line\n", workspace: "local line\n", fingerprint: "original" };
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@/components/editor-picker", () => ({ EditorPicker: () => null }));
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => ({ connection }) }));
vi.mock("@/state/workspace-context", () => ({
  useWorkspaceSelect: (select: (state: object) => unknown) => select({ prefs: defaultPrefs }),
  useWorkspacePick: () => ({ prefs: defaultPrefs }),
}));

function Review({ session = connection }: { session?: P4Connection }) {
  const comparison = useShelfComparison(session);
  return <TooltipProvider>
    <button onClick={() => comparison.open({ kind: "shelf", path, changeId: "73" })}>Compare</button>
    {comparison.dialog}
  </TooltipProvider>;
}

let root: Root;
let container: HTMLDivElement;
const button = (label: string) => [...document.querySelectorAll("button")]
  .find(node => node.textContent === label || node.getAttribute("aria-label") === label);
const click = (label: string) => act(async () => button(label)!.click());
beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  setLanguagePreference("en");
  vi.mocked(invoke).mockReset().mockResolvedValue(undefined);
  container = document.body.appendChild(document.createElement("div"));
  root = createRoot(container);
  await act(async () => root.render(<Review />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setLanguagePreference("system");
});

it("swaps the reviewed bytes and captions together and opens exactly that pair in P4Merge", async () => {
  vi.mocked(invoke).mockResolvedValueOnce(preview);
  await click("Compare");
  expect(invoke).toHaveBeenCalledExactlyOnceWith("p4_compare_shelf", { connection, depotPath: path, changeId: "73" });
  for (const swapped of [false, true]) {
    if (swapped) await click("Swap sides");
    const text = document.querySelector('[role="dialog"]')!.textContent!;
    expect(text).toMatch(swapped ? /Workspace file.*Shelf CL 73/s : /Shelf CL 73.*Workspace file/s);
    expect(text).toMatch(swapped ? /local line.*shelved line/s : /shelved line.*local line/s);
    await click("Open in P4Merge");
    expect(invoke).toHaveBeenLastCalledWith("open_diff_document", {
      source: { kind: "perforce", connection, source: { kind: "shelfWorkspace", changeId: "73", path, swapped, fingerprint: "original" } },
      line: null, externalDiff: true,
    });
  }
  expect(invoke).toHaveBeenCalledTimes(3);
  const error = vi.spyOn(toast, "error").mockReturnValue("stale");
  vi.mocked(invoke).mockRejectedValueOnce({ code: "staleReview" });
  await click("Open in P4Merge");
  expect(error).toHaveBeenCalledExactlyOnceWith(t("common.staleComparison"));
  vi.mocked(invoke).mockResolvedValueOnce({ ...preview, shelf: "new shelf", fingerprint: "fresh" });
  await click("Refresh");
  expect(document.body.textContent).toContain("new shelf");
  await click("Open in P4Merge");
  expect(invoke).toHaveBeenLastCalledWith("open_diff_document", expect.objectContaining({
    source: expect.objectContaining({ source: expect.objectContaining({ swapped: true, fingerprint: "fresh" }) }),
  }));
});

it.each([
  [{ action: "move/add", workspaceMissing: true, workspace: null }, "Shelf CL 73 · Added", "Workspace file · Missing", "shelved line"],
  [{ action: "delete", shelf: null }, "Shelf CL 73 · Deleted", "Workspace file", "local line"],
  [{ binary: true, workspace: null, shelf: null }, "Shelf CL 73", "Workspace file", t("p4.binaryFile")],
] as const)("handles one-sided and binary comparisons %o", async (patch, left, right, content) => {
  vi.mocked(invoke).mockResolvedValueOnce({ ...preview, ...patch });
  await click("Compare");
  for (const label of [left, right, content]) expect(document.body.textContent).toContain(label);
  expect(button("Open in P4Merge")).toBeDefined();
});

it("does not launch a tool with two absent files", async () => {
  vi.mocked(invoke).mockResolvedValueOnce({ ...preview, action: "move/delete", shelf: null, workspace: null, workspaceMissing: true });
  await click("Compare");
  expect(document.body.textContent).toContain("Shelf CL 73 · Deleted");
  expect(document.body.textContent).toContain("Workspace file · Missing");
  expect(button("Swap sides")?.disabled).toBe(true);
  expect(button("Open in P4Merge")).toBeUndefined();
});

it("withholds external actions during an error, retry and connection switch", async () => {
  vi.mocked(invoke).mockRejectedValueOnce(new Error("Unavailable"));
  await click("Compare");
  expect(button("Open in P4Merge")).toBeUndefined();
  let finish!: (result: P4ShelfComparison) => void;
  vi.mocked(invoke).mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  await click("Retry");
  expect(button("Open in P4Merge")).toBeUndefined();
  await act(async () => root.render(<Review session={{ ...connection }} />));
  await act(async () => finish(preview));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
