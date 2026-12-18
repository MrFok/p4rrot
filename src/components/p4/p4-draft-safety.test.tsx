// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguagePreference } from "@/i18n";
import { p4Api } from "@/lib/p4";
import { P4Pending } from "./p4-pending";
import { P4TreeCacheProvider } from "./p4-tree-cache";

const original = { id: "41", description: "Original", files: [], shelved: false };
const other = { ...original, id: "42", description: "Other" };
const state = {
  connection: { root: "/work", client: "sample" },
  pending: [original, other], pendingShelves: {}, selectedChange: original.id,
  description: original.description, busy: false, saveChange: vi.fn(),
};

vi.mock("@/state/p4-context", () => ({ useP4Pick: () => state }));
vi.mock("@/state/use-panel-group-layout", () => ({ usePanelGroupLayout: () => ({}) }));
vi.mock("@/state/use-p4-pending-expansion", () => ({
  useP4PendingExpansion: () => ({ openChanges: new Set(), shelvedOpen: new Set() }),
}));
vi.mock("./p4-diff", () => ({ P4Diff: () => null }));
vi.mock("@/components/ui/resizable", () => {
  const panel = ({ children }: { children: ReactNode }) => children;
  return { ResizablePanel: panel, ResizablePanelGroup: panel, ResizableHandle: () => null };
});

let host: HTMLDivElement, root: Root;

async function renderPending(visible = true) {
  await act(async () => root.render(
    <TooltipProvider>
      <P4TreeCacheProvider>
        {visible && <P4Pending showHistory={false} onToggleHistory={vi.fn()} />}
      </P4TreeCacheProvider>
    </TooltipProvider>,
  ));
}

function button(label: string) {
  const match = [...host.querySelectorAll("button")].find(node =>
    node.getAttribute("aria-label") === label || node.textContent === label);
  if (!match) throw new Error("Missing button: " + label);
  return match;
}

async function click(label: string) {
  await act(async () => button(label).click());
}

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  setLanguagePreference("en");
  state.pending = [original, other];
  state.selectedChange = original.id;
  state.description = original.description;
  state.busy = false;
  state.saveChange.mockReset();
  vi.spyOn(p4Api, "changeJobs").mockResolvedValue({
    description: original.description, fingerprint: "reviewed", links: [{ id: "issue-1", status: "same" }],
    statuses: ["same"], defaultStatus: "same",
  });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await renderPending();
  await act(async () => {
    host.querySelector('[data-change="41"] [aria-keyshortcuts="F2"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
  });
  const field = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Revised");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("keeps a failed save bound to the reviewed change and jobs after navigation", async () => {
  state.saveChange.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  await click("Unlink");
  await click("Save");
  await renderPending(false);
  state.selectedChange = other.id;
  state.description = other.description;
  await renderPending();
  expect(host.querySelector("textarea")?.value).toBe("Revised");
  await click("Save");
  expect(state.saveChange).toHaveBeenCalledTimes(2);
  expect(state.saveChange).toHaveBeenLastCalledWith("41", "Revised", { fingerprint: "reviewed", links: [] });
  await renderPending(false);
  await renderPending();
  expect(host.querySelector("textarea")).toBeNull();
});

it("blocks saving a missing change into the current selection and forgets a canceled draft", async () => {
  await renderPending(false);
  state.pending = [other];
  state.selectedChange = other.id;
  state.description = other.description;
  await renderPending();
  expect(host.querySelector("textarea")?.value).toBe("Revised");
  expect(button("Save").disabled).toBe(true);
  await click("Cancel");
  await renderPending(false);
  await renderPending();
  expect(host.querySelector("textarea")).toBeNull();
  expect(state.saveChange).not.toHaveBeenCalled();
});

async function remountDuringSave() {
  let finish!: (saved: boolean) => void;
  state.saveChange.mockReturnValueOnce(new Promise<boolean>(resolve => { finish = resolve; }));
  await click("Save");
  state.busy = true;
  await renderPending(false);
  await renderPending();
  expect(button("Save").disabled).toBe(true);
  return finish;
}

it("retires a successfully saved draft even when Pending remounts before completion", async () => {
  const finish = await remountDuringSave();
  await act(async () => finish(true));
  state.busy = false;
  await renderPending();
  expect(host.querySelector("textarea")).toBeNull();
});

it("keeps newer job edits on the same draft when an earlier save succeeds", async () => {
  const finish = await remountDuringSave();
  state.busy = false;
  await renderPending();
  await click("Unlink");
  await act(async () => finish(true));
  await renderPending(false);
  await renderPending();
  expect(host.querySelector("textarea")?.value).toBe("Revised");
  await click("Save");
  expect(state.saveChange).toHaveBeenLastCalledWith("41", "Revised", { fingerprint: "reviewed", links: [] });
});
