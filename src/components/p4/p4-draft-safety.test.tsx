// @vitest-environment jsdom
import { act, StrictMode, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguagePreference } from "@/i18n";
import { p4Api } from "@/lib/p4";
import { chooseChoice } from "@/test/choose-choice";
import { toast } from "sonner";
import { P4Pending } from "./p4-pending";
import { P4TreeCacheProvider } from "./p4-tree-cache";

const original = { id: "41", description: "Original", files: [{ depotPath: "//depot/a", action: "edit", shelved: false }], shelved: false };
const other = { ...original, id: "42", description: "Other" };
const form = {
  description: original.description, fingerprint: "reviewed", links: [{ id: "issue-1", status: "same" }],
  statuses: ["same", "resolved"], defaultStatus: "resolved",
};
const state = {
  connection: { root: "/work", client: "sample" },
  pending: [original, other], pendingShelves: {}, selectedChange: original.id,
  description: original.description, busy: false, saveChange: vi.fn(), selectChange: vi.fn(),
};

vi.mock("@/state/p4-context", () => ({ useP4Pick: () => state }));
vi.mock("@/state/use-panel-group-layout", () => ({ usePanelGroupLayout: () => ({}) }));
vi.mock("@/state/use-p4-pending-expansion", () => ({
  useP4PendingExpansion: () => ({ openChanges: new Set(), shelvedOpen: new Set(), setExpanded: vi.fn() }),
}));
vi.mock("./p4-diff", () => ({ P4Diff: () => null }));
vi.mock("@/components/ui/resizable", () => {
  const panel = ({ children }: { children: ReactNode }) => children;
  return { ResizablePanel: panel, ResizablePanelGroup: panel, ResizableHandle: () => null };
});

let host: HTMLDivElement, root: Root;

async function renderPending(visible = true) {
  await act(async () => root.render(
    <StrictMode>
      <TooltipProvider>
        <P4TreeCacheProvider>
          {visible && <P4Pending showHistory={false} onToggleHistory={vi.fn()} />}
        </P4TreeCacheProvider>
      </TooltipProvider>
    </StrictMode>,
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
  vi.spyOn(toast, "info").mockReturnValue("notice");
  vi.spyOn(p4Api, "searchJobs").mockResolvedValue({ jobs: [], more: false });
  vi.spyOn(p4Api, "changeJobs").mockImplementation(async (_, id) =>
    id === original.id ? form : { ...form, description: other.description, fingerprint: "other" });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await renderPending();
});

async function doubleClick(id: string) {
  const header = host.querySelector<HTMLButtonElement>(`[data-change="${id}"] [aria-keyshortcuts="F2"]`)!;
  await act(async () => header.click());
  await act(async () => header.click());
  await act(async () => { header.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })); });
}

async function startEdit() {
  await act(async () => {
    host.querySelector('[data-change="41"] [aria-keyshortcuts="F2"]')!.dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true }));
  });
  await typeDescription("Revised");
}

async function typeDescription(text: string) {
  const field = host.querySelector("textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("switches clean editors and uses the loaded form as the baseline after undo", async () => {
  vi.mocked(p4Api.changeJobs).mockResolvedValueOnce({ ...form, description: "Full description" });
  await doubleClick("41");
  await typeDescription("Revised");
  await typeDescription("Full description");
  await doubleClick("42");
  expect(host.querySelector("textarea")?.value).toBe("Other");
  await doubleClick("41");
  expect(host.querySelector("textarea")?.value).toBe("Original");
  expect(toast.info).not.toHaveBeenCalled();
});

it("switches after restoring job status even with a different submit selection", async () => {
  await doubleClick("41");
  await chooseChoice(button("Keep current status"), "resolved");
  await chooseChoice(button("resolved"), "same");
  await act(async () => host.querySelector<HTMLInputElement>('input[aria-label="//depot/a"]')!.click());
  await doubleClick("42");
  expect(host.querySelector("textarea")?.value).toBe("Other");
  expect(toast.info).not.toHaveBeenCalled();
});

it("guards a description already edited in the session before the form loads", async () => {
  state.description = "Local draft";
  await renderPending();
  vi.mocked(p4Api.changeJobs).mockRejectedValueOnce(new Error("Unavailable"));
  await doubleClick("41");
  await doubleClick("42");
  expect(toast.info).toHaveBeenCalledOnce();
  await doubleClick("41");
  expect(host.querySelector("textarea")?.value).toBe("Local draft");
  expect(button("Save").disabled).toBe(false);
});

it.each(["text", "unlink", "status", "preference"])("protects a changed %s across double clicks", async kind => {
  await doubleClick("41");
  if (kind === "text") await typeDescription("");
  if (kind === "unlink") await click("Unlink");
  if (kind === "status") await chooseChoice(button("Keep current status"), "resolved");
  if (kind === "preference") await chooseChoice(button("Server default (resolved)"), "same");
  await doubleClick("41");
  expect(toast.info).not.toHaveBeenCalled();
  await doubleClick("42");
  expect(toast.info).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ position: "top-center" }));
  expect(host.querySelector("textarea")?.value).toBe(kind === "text" ? "" : "Original");
  expect(p4Api.changeJobs).toHaveBeenCalledTimes(1);
  if (kind === "unlink") expect(host.textContent).not.toContain("Unlink");
  if (kind === "status") expect(button("resolved")).toBeTruthy();
  if (kind === "preference") expect(host.textContent).not.toContain("Server default (resolved)");
});

it("ignores a late failure after switching away and back during the first read", async () => {
  let reject!: (error: Error) => void;
  vi.mocked(p4Api.changeJobs).mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
  await doubleClick("41");
  await doubleClick("41");
  expect(p4Api.changeJobs).toHaveBeenCalledOnce();
  await doubleClick("42");
  await doubleClick("41");
  await act(async () => reject(new Error("Late failure")));
  expect(host.querySelector("textarea")?.readOnly).toBe(false);
  expect(button("Save").disabled).toBe(false);
  expect(toast.info).not.toHaveBeenCalled();
});

it.each(["double click", "Retry"])("recovers a failed read using %s without closing the editor", async method => {
  vi.mocked(p4Api.changeJobs).mockRejectedValueOnce(new Error("Unavailable"));
  await doubleClick("41");
  expect(button("Save").disabled).toBe(true);
  if (method === "Retry") await click("Retry");
  else await doubleClick("41");
  expect(host.querySelector("textarea")?.readOnly).toBe(false);
  expect(button("Save").disabled).toBe(false);
  expect(p4Api.changeJobs).toHaveBeenCalledTimes(2);
});

it("keeps a failed save bound to the reviewed change and jobs after navigation", async () => {
  await startEdit();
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
  await startEdit();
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
  await startEdit();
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
