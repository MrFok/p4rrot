// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { InlineReview } from "./p4-presubmit-review-dialog";
import { P4ChangeDialog } from "./p4-change-dialog";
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

const selectedPaths = report.files.map(file => file.path);
const opened = {
  ...change, id: "default", shelved: false,
  files: [...change.files, ...selectedPaths.map(depotPath => ({ ...change.files[0], depotPath }))],
};
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  vi.unstubAllGlobals();
});

async function render(target: P4Changelist, paths = selectedPaths, options: { connection?: P4Connection; shelfPaths?: string[] } = {}) {
  await act(async () => root.render(<InlineReview connection={connection} change={target} selectedPaths={paths} {...options} />));
}

async function reviewSources(label = "Local review") {
  await act(async () => {
    button(label).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  });
  return [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
}

it.each([false, true])("reviews checked files inside the existing form (expanded: %s)", async expanded => {
  const calls = vi.fn(() => report);
  mockIPC(calls);
  const request = { id: "default", description: "", mode: "edit" as const, connection };
  const submit = vi.fn();
  const save = vi.fn();
  await act(async () => root.render(
    <TooltipProvider>
      <P4ChangeDialog request={request} draft={{ request, text: "Draft" }} expanded={expanded}
        change={opened} openedCount={opened.files.length} available busy={false}
        onConfirm={save} onSubmitFiles={submit} onClose={vi.fn()} />
    </TooltipProvider>,
  ));
  const unselected = document.querySelector<HTMLInputElement>('[aria-label="//depot/a"]')!;
  await act(async () => unselected.click());
  expect(button("Local review").closest("section")?.textContent).toBe("Local review");
  await click("Local review");
  expect(calls).toHaveBeenCalledWith("p4_presubmit_review", expect.objectContaining({
    connection, changeId: "default", source: "opened", selectedPaths,
  }));
  expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(expanded ? 1 : 0);
  expect(document.querySelector("form")?.textContent).toContain("Partial coverage");
  await click("Possible credential");
  expect(document.querySelector("form mark")?.textContent).toContain(":7");
  await click("Dismiss");
  await act(async () => unselected.click());
  expect(document.body.textContent).not.toContain("Partial coverage");
  expect(document.querySelector("textarea")?.value).toBe("Draft");
  expect(submit).not.toHaveBeenCalled();
  expect(save).not.toHaveBeenCalled();
});

it("keeps shelf confirmation separate from disclosure and submission", async () => {
  const manage = vi.fn();
  const submit = vi.fn();
  const request = { id: change.id, description: "Draft", mode: "submit" as const };
  const show = async (busy: boolean, shelfFingerprint?: string) => act(async () => root.render(
    <TooltipProvider>
      <P4ChangeDialog request={request} draft={{ request }} change={change} openedCount={1}
        available busy={busy} shelved shelf={{ status: "ready", detail: { ...change, shelfFingerprint } }}
        onManageShelf={manage} onConfirm={submit} onClose={vi.fn()} />
    </TooltipProvider>,
  ));
  await show(false);
  expect(button("Delete shelf").disabled).toBe(true);
  await show(false, "reviewed");
  const toggle = button("Shelved files");
  const remove = button("Delete shelf");
  expect(toggle.parentElement).toBe(remove.parentElement);
  expect(button("Submit changelist").disabled).toBe(true);
  await click("Shelved files");
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(manage).not.toHaveBeenCalled();
  await click("Delete shelf");
  expect(manage).toHaveBeenCalledOnce();
  expect(toggle.getAttribute("aria-expanded")).toBe("false");
  expect(submit).not.toHaveBeenCalled();
  await show(true, "reviewed");
  expect(button("Delete shelf").disabled).toBe(true);
});

it("uses separate opened and shelf paths for mixed changes, preserving coverage and totals", async () => {
  const calls = vi.fn((cmd: string, _args: unknown) => cmd === "p4_presubmit_review" ? report : false);
  mockIPC((cmd, args) => calls(cmd, args));
  const openedPaths = ["//depot/a"];
  await render(change, openedPaths);
  const loading = await reviewSources();
  expect(loading[1].getAttribute("aria-disabled")).toBe("true");
  expect(calls).not.toHaveBeenCalled();
  await render(change, openedPaths, { shelfPaths: selectedPaths });
  const sources = await reviewSources();
  expect(sources.map(item => item.textContent)).toEqual(["Opened · saved files", "Shelved"]);
  await act(async () => sources[0].click());
  expect(calls).toHaveBeenCalledWith("p4_presubmit_review", expect.objectContaining({ source: "opened", selectedPaths: openedPaths }));
  expect(document.querySelector('[role="status"]')?.textContent).toContain("Opened · saved files");
  const rerun = await reviewSources("Run again");
  await act(async () => rerun[1].click());
  expect(document.querySelector('[role="status"]')?.textContent).toContain("Shelved");
  expect(calls).toHaveBeenCalledWith("p4_presubmit_review", expect.objectContaining({ changeId: "78", source: "shelved", selectedPaths, connection }));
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
  expect(calls).toHaveBeenCalledWith("p4_presubmit_recheck", expect.objectContaining({ selectedPaths, snapshotId: report.snapshotId, source: "shelved" }));
  await render(change, openedPaths, { shelfPaths: ["//depot/other"] });
  expect(document.body.textContent).not.toContain("Snapshot out of date");
  expect(document.body.textContent).not.toContain("Partial coverage");
  expect(calls.mock.calls.map(([cmd]) => cmd)).toEqual(["p4_presubmit_review", "p4_presubmit_review", "p4_presubmit_recheck"]);
});

it("reviews a shelf-only change using its selected paths without a source switch", async () => {
  const calls = vi.fn(() => report);
  mockIPC(calls);
  await render({ ...change, files: [] });
  await click("Local review");
  expect(calls).toHaveBeenCalledWith("p4_presubmit_review", expect.objectContaining({
    changeId: "78", source: "shelved", selectedPaths,
  }));
  expect(document.querySelector('[aria-haspopup="menu"]')).toBeNull();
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
  await render({ ...change, id: "default" });
  expect(button("Local review").hasAttribute("aria-haspopup")).toBe(false);
  await click("Local review");
  await click("Cancel");
  await act(async () => finish({ ...report, status: "complete_clean", findings: [] }));
  expect(document.body.textContent).toContain("Cancelled");
  expect(document.body.textContent).not.toContain("no findings");
  expect(requests).toEqual(["p4_presubmit_review", "p4_presubmit_cancel"]);
});

it("cancels superseded requests and ignores results from earlier scopes", async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const calls = vi.fn((cmd: string, _args: unknown) => cmd === "p4_presubmit_review" ? pending : undefined);
  mockIPC((cmd, args) => calls(cmd, args));
  await render(opened, []);
  expect(button("Local review").disabled).toBe(true);
  await render(opened);
  await click("Local review");
  await render(opened, [...selectedPaths].reverse());
  expect(calls).toHaveBeenCalledTimes(1);
  await render(opened, ["//depot/a"]);
  const first = calls.mock.calls[0][1] as { runId: string };
  expect(calls).toHaveBeenCalledWith("p4_presubmit_cancel", { runId: first.runId });
  await click("Local review");
  await render(opened, ["//depot/a"], { connection: { ...connection, client: "other" } });
  await act(async () => finish(report));
  expect(calls.mock.calls.map(([cmd]) => cmd)).toEqual([
    "p4_presubmit_review", "p4_presubmit_cancel", "p4_presubmit_review", "p4_presubmit_cancel",
  ]);
  expect(document.body.textContent).not.toContain("Partial coverage");
  expect(button("Local review").disabled).toBe(false);
});
