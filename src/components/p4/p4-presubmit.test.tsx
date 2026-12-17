// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { PresubmitReviewDialog } from "./p4-presubmit-review-dialog";
import { P4Pending } from "./p4-pending";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { P4Changelist, P4Connection } from "@/types/p4";

const connection: P4Connection = { user: "me", client: "client", root: "/work", charset: "", port: "local", server: "", stream: null };
const change: P4Changelist = {
  id: "78", description: "", shelved: true, client: "client", user: "me", time: 0, status: "pending",
  files: [{ depotPath: "//depot/a", localPath: "", action: "edit", rev: "3", shelved: false, binary: false, status: "", detail: "" }],
};
const report = {
  snapshotId: "first", status: "partial",
  files: [{ path: "//depot/<script>", action: "edit", base: 3 }, { path: "//depot/image", action: "add", excluded: "binary" }],
  findings: [{ file: 0, rule: "secret", severity: "error", line: 7, evidence: "[REDACTED]" }],
};

const button = (text: string) => [...document.querySelectorAll("button")].find(b => b.textContent?.includes(text))!;
const click = async (text: string) => act(async () => button(text).click());

async function render(target: P4Changelist) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement("div"));
  await act(async () => root.render(<PresubmitReviewDialog connection={connection} change={target} onClose={vi.fn()} />));
  return () => act(async () => root.unmount());
}
afterEach(() => clearMocks());

vi.mock("@/state/p4-context", () => ({
  useP4Pick: () => ({
    connection, pending: [{ ...change, id: "default", shelved: false }, change],
    selectedChange: "default", pendingShelves: {}, busy: false,
  }),
}));
vi.mock("@/state/use-panel-group-layout", () => ({ usePanelGroupLayout: () => ({}) }));
vi.mock("@/state/use-p4-pending-expansion", () => ({
  useP4PendingExpansion: () => ({ openChanges: new Set(), shelvedOpen: new Set() }),
}));
vi.mock("./p4-diff", () => ({ P4Diff: () => null }));
vi.mock("@/components/ui/resizable", () => {
  const panel = ({ children }: { children: React.ReactNode }) => children;
  return { ResizablePanel: panel, ResizablePanelGroup: panel, ResizableHandle: () => null };
});

it("opens the toolbar selection and the right-clicked row independently without a description", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} unobserve() {} });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const invoke = vi.fn();
  mockIPC(invoke);
  try {
    await act(async () => root.render(<TooltipProvider><P4Pending showHistory={false} onToggleHistory={vi.fn()} /></TooltipProvider>));
    await click("Review changelist");
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("default");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
    const row = host.querySelector('[data-change="78"]')!;
    await act(async () => { row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })); });
    const menu = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(el => el.textContent === "Review changelist");
    await act(async () => menu!.click());
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("78");
    expect(invoke).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it("binds the clicked changelist and requires a source, preserving coverage and totals", async () => {
  const calls = vi.fn((cmd: string, _args: unknown) => cmd === "p4_presubmit_review" ? report : false);
  mockIPC((cmd, args) => calls(cmd, args));
  const close = await render(change);
  try {
    expect(button("Run review").disabled).toBe(true);
    await act(async () => document.querySelectorAll<HTMLInputElement>("input[type=radio]")[1].click());
    await click("Run review");
    expect(calls).toHaveBeenCalledWith("p4_presubmit_review", expect.objectContaining({ changeId: "78", source: "shelved", connection }));
    expect(document.body.textContent).toContain("Binary file");
    expect(document.body.querySelector("script")).toBeNull();
    await click("Possible credential");
    expect(document.querySelector("mark")?.textContent).toContain(":7");
    await click("Dismiss");
    expect(document.body.textContent).toContain("Findings: 1 · Dismissed: 1");
    expect(document.body.textContent).toContain("Partial coverage");
    await click("Restore");
    await click("Check for changes");
    expect(document.body.textContent).toContain("Snapshot out of date");
    expect(calls.mock.calls.map(([cmd]) => cmd)).toEqual(["p4_presubmit_review", "p4_presubmit_recheck"]);
  } finally { await close(); }
});

it("restricts default to saved files and rejects late clean results after cancellation", async () => {
  const requests: string[] = [];
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  mockIPC((cmd, args) => {
    requests.push(cmd);
    if (cmd === "p4_presubmit_review") {
      expect(args).toMatchObject({ changeId: "default", source: "opened" });
      return pending;
    }
  });
  const close = await render({ ...change, id: "default" });
  try {
    expect(document.querySelectorAll("input[type=radio]")).toHaveLength(1);
    await click("Run review");
    await click("Cancel");
    await act(async () => finish({ ...report, status: "complete_clean", findings: [] }));
    expect(document.body.textContent).toContain("Cancelled");
    expect(document.body.textContent).not.toContain("no findings");
    expect(requests).toEqual(["p4_presubmit_review", "p4_presubmit_cancel"]);
  } finally { await close(); }
});
