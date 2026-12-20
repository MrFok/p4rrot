// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLanguagePreference } from "@/i18n";
import { invalidateJobs } from "@/lib/p4-job-cache";
import { chooseChoice } from "@/test/choose-choice";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { P4JobPage } from "@/types/p4";
import { P4ChangeDialog, type ChangeDialogRequest } from "./p4-change-dialog";

const api = vi.hoisted(() => ({ changeJobs: vi.fn(), searchJobs: vi.fn(), jobDetail: vi.fn(), jobChanges: vi.fn(), describe: vi.fn() }));
vi.mock("@/lib/p4", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/p4")>(), p4Api: api }));
const connection = { root: "/sample", port: "example.test:1666", user: "sample", client: "sample", charset: "", stream: null, server: "fixture" };
function savedJobDefaults() {
  return Object.keys(localStorage).filter(key => key.startsWith("p4rrot.fixStatus.")).map(key => localStorage.getItem(key));
}
const close = vi.fn();
const confirm = vi.fn(async () => true);
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  vi.clearAllMocks();
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  localStorage.clear();
  api.changeJobs.mockResolvedValue({
    description: "Fixture", fingerprint: "snapshot", links: [{ id: "issue-11", status: "same" }],
    statuses: ["active", "verified", "resolved", "same"], defaultStatus: "verified",
  });
  api.searchJobs.mockResolvedValue({ jobs: [
    { id: "issue-11", description: "Previous issue", status: "active" },
    { id: "issue-12", description: "Another issue", status: "active" },
  ], more: false });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  invalidateJobs(connection, "server");
  host.remove();
  localStorage.clear();
});

async function open(overrides: Partial<ChangeDialogRequest> = {}) {
  const request: ChangeDialogRequest = { id: "42", mode: "submit", description: "Fixture", connection, ...overrides };
  await act(async () => root.render(
    <TooltipProvider>
      <P4ChangeDialog key={request.id} request={request} available openedCount={1} busy={false} onConfirm={confirm} onClose={close} />
    </TooltipProvider>,
  ));
}

function button(name: string) {
  const match = [...document.querySelectorAll<HTMLButtonElement>("button")].find(element =>
    element.getAttribute("aria-label") === name || element.textContent?.trim() === name);
  if (!match) throw new Error("Missing button: " + name);
  return match;
}

async function click(name: string) {
  await act(async () => button(name).click());
}

function pendingSearch() {
  let resolve!: (page: P4JobPage) => void;
  api.searchJobs.mockReturnValueOnce(new Promise<P4JobPage>(done => { resolve = done; }));
  return resolve;
}

it("reuses exact titles across drafts while reloading editable fixes and searching only for missing ids", async () => {
  await open();
  const links = ["issue-12", "issue-11"].map(id => ({ id, status: "same" }));
  api.changeJobs.mockResolvedValueOnce({ description: "Fixture", fingerprint: "v2", links, statuses: ["same"] });
  await open({ id: "43" });
  await open();
  expect(api.changeJobs).toHaveBeenCalledTimes(3);
  expect(api.searchJobs.mock.calls).toEqual([[connection, "issue-11"], [connection, "issue-12"]]);
  expect(button("View job issue-11").nextElementSibling?.textContent).toBe("Previous issue");
  await click("Browse jobs");
  expect(api.searchJobs).toHaveBeenLastCalledWith(connection, "");
});

it("loads visible linked titles first, including beyond the first 24, and reuses them on reopen", async () => {
  const links = Array.from({ length: 48 }, (_, i) => ({ id: "job" + i, status: "same" }));
  api.changeJobs.mockResolvedValue({ description: "Fixture", fingerprint: "v1", links, statuses: ["same"] });
  api.searchJobs.mockImplementation(async (_connection, query: string) => ({
    jobs: query.split("|").map(id => ({ id, description: "Title " + id, status: "open" })), more: false,
  }));
  await open();
  expect(api.searchJobs).toHaveBeenCalledTimes(2);
  const last = button("View job job47");
  expect(last.nextElementSibling).toBeNull();
  const viewport = last.closest(".overflow-y-auto")!;
  await act(async () => {
    viewport.scrollTop = 43 * 28;
    viewport.dispatchEvent(new Event("scroll"));
  });
  expect(last.nextElementSibling?.textContent).toBe("Title job47");
  expect(api.searchJobs).toHaveBeenCalledTimes(4);
  await act(async () => root.render(null));
  await open();
  expect(button("View job job0").nextElementSibling?.textContent).toBe("Title job0");
  expect(api.searchJobs).toHaveBeenCalledTimes(4);
  expect(api.changeJobs).toHaveBeenCalledTimes(2);
});

it.each(["edit", "submit"] as const)("shows only exact linked titles in %s and saves the original fixes", async mode => {
  const links = ["issue-11", "issue-12", "issue-13", "a|b"].map(id => ({ id, status: "same" }));
  api.changeJobs.mockResolvedValueOnce({ description: "Fixture", fingerprint: "v1", links, statuses: ["same"] });
  api.searchJobs.mockResolvedValueOnce({ jobs: [
    { id: "issue-110", description: "Wrong issue", status: "active" },
    { id: "issue-13", description: "  ", status: "active" },
    { id: "issue-12", description: "\n  Fix layout  \r\nPrivate body", status: "active" },
  ], more: true });
  await open({ mode });
  expect(api.searchJobs).toHaveBeenCalledExactlyOnceWith(connection, "issue-11|issue-12|issue-13");
  expect(api.jobDetail).not.toHaveBeenCalled();
  expect(button("View job issue-12").nextElementSibling?.textContent).toBe("Fix layout");
  expect(document.body.textContent).not.toContain("Wrong issue");
  expect(document.body.textContent).not.toContain("Private body");
  for (const id of ["issue-11", "issue-13", "a|b"]) expect(button("View job " + id).disabled).toBe(false);
  await click(mode === "edit" ? "Save" : "Submit changelist");
  expect(confirm).toHaveBeenCalledExactlyOnceWith("Fixture", { fingerprint: "v1", links });
});

it("limits background searches and keeps the form usable while a batch is pending or fails", async () => {
  const links = Array.from({ length: 100 }, (_, i) => ({ id: "job" + i, status: "same" }));
  api.changeJobs.mockResolvedValueOnce({ description: "Fixture", fingerprint: "v1", links, statuses: ["same", "resolved"] });
  const finish = pendingSearch();
  api.searchJobs.mockRejectedValueOnce(new Error("denied"));
  await open();
  await chooseChoice(button("Keep current status"), "resolved");
  expect(api.searchJobs).toHaveBeenCalledOnce();
  expect(button("Submit changelist").disabled).toBe(false);
  await act(async () => finish({ jobs: [], more: false }));
  expect(api.searchJobs).toHaveBeenCalledTimes(2);
  expect(document.querySelector('[role="alert"]')).toBeNull();
  expect(button("View job job99").disabled).toBe(false);
  await click("Submit changelist");
  expect(confirm).toHaveBeenCalledWith("Fixture", { fingerprint: "v1", links: links.map(({ id }) => ({ id, status: "resolved" })) });
});

it("drops late summaries and stops queued searches when the connection changes", async () => {
  const links = ["issue-11", "issue-12", "issue-13", "issue-14"].map(id => ({ id, status: "same" }));
  api.changeJobs.mockResolvedValueOnce({ description: "Fixture", fingerprint: "old", links, statuses: ["same"] });
  const finish = pendingSearch();
  await open();
  const other = { ...connection, client: "other" };
  await open({ connection: other });
  await act(async () => finish({ jobs: [{ id: "issue-13", description: "Old workspace", status: "open" }], more: false }));
  expect(api.searchJobs.mock.calls).toEqual([
    [connection, "issue-11|issue-12|issue-13"],
    [other, "issue-11"],
  ]);
  expect(document.body.textContent).not.toContain("Old workspace");
  expect(document.body.textContent).toContain("Previous issue");
});

it("keeps the search title when an unlinked job is relinked before its initial lookup finishes", async () => {
  const finish = pendingSearch();
  await open();
  await click("Unlink issue-11");
  await click("Browse jobs");
  await click("Link issue-11");
  await click("Hide search");
  await act(async () => finish({ jobs: [{ id: "issue-11", description: "Outdated", status: "open" }], more: false }));
  expect(button("View job issue-11").nextElementSibling?.textContent).toBe("Previous issue");
  expect(api.searchJobs).toHaveBeenCalledTimes(2);
});

it("reads the selected job and related changes without submitting the draft", async () => {
  api.jobDetail.mockRejectedValueOnce(new Error("denied")).mockResolvedValueOnce({
    status: "active", user: "sample", description: "Summary line\n\nFull <details>", priority: "High",
  });
  api.jobChanges.mockResolvedValueOnce(["123"]);
  api.describe.mockResolvedValueOnce({ change: { description: "Related work" } });
  await open();
  await click("Browse jobs");
  await click("View job issue-12");
  expect(api.jobDetail).toHaveBeenCalledWith(connection, "issue-12");
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Could not load");
  await click("Retry");
  expect(document.body.textContent).toContain("Full <details>");
  expect(api.jobChanges).not.toHaveBeenCalled();
  await click("Linked changes");
  expect(api.jobChanges).toHaveBeenCalledWith(connection, "issue-12");
  await click("#123");
  expect(api.describe).toHaveBeenCalledWith(connection, "123");
  expect(document.body.textContent).toContain("Related work");
  expect(confirm).not.toHaveBeenCalled();
  expect(close).not.toHaveBeenCalled();
});

it("searches on Enter without submitting and confirms only the reviewed fixes", async () => {
  await open();
  const browse = button("Browse jobs");
  expect(browse.previousElementSibling?.textContent).toBe("Linked jobs (1)");
  expect(browse.getAttribute("aria-expanded")).toBe("false");
  await click("Browse jobs");
  expect(browse.getAttribute("aria-expanded")).toBe("true");
  expect(api.searchJobs).toHaveBeenCalledWith(connection, "");
  expect(button("Linked").disabled).toBe(true);
  const input = document.querySelector<HTMLInputElement>('input[type="search"]')!;
  expect(input.closest("form")).toBe(browse.closest("form"));
  expect(document.activeElement).toBe(input);
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "issue-12");
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  const key = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  await act(async () => { input.dispatchEvent(key); });
  expect(key.defaultPrevented).toBe(true);
  expect(api.searchJobs).toHaveBeenLastCalledWith(connection, "issue-12");
  await click("Link issue-12");
  await chooseChoice(button("Keep current status"), "resolved");
  expect(confirm).not.toHaveBeenCalled();
  await click("Submit changelist");
  expect(confirm).toHaveBeenCalledWith("Fixture", { fingerprint: "snapshot", links: [
    { id: "issue-11", status: "resolved" }, { id: "issue-12", status: "resolved" },
  ] });
  expect(close).toHaveBeenCalledOnce();
  expect(savedJobDefaults()).toEqual([]);
});

it("preserves mixed server statuses until a shared status is explicitly chosen", async () => {
  const links = [{ id: "issue-11", status: "same" }, { id: "issue-12", status: "active" }];
  api.changeJobs.mockResolvedValueOnce({ description: "Fixture", fingerprint: "v1", links,
    statuses: ["active", "resolved", "same"], defaultStatus: "resolved" });
  await open({ mode: "edit" });
  expect(button("Mixed — choose for all")).toBeTruthy();
  await click("Save");
  expect(confirm).toHaveBeenCalledWith("Fixture", { fingerprint: "v1", links });
});

it("discards removals and default changes on cancel", async () => {
  await open({ mode: "edit" });
  await chooseChoice(button("Server default (verified)"), "active");
  await click("Unlink issue-11");
  await click("Cancel");
  expect(confirm).not.toHaveBeenCalled();
  expect(savedJobDefaults()).toEqual([]);
});

it("remembers the new-link default for this connection only after successful save", async () => {
  confirm.mockResolvedValueOnce(false);
  await open({ mode: "edit" });
  await chooseChoice(button("Server default (verified)"), "active");
  await click("Save");
  expect(close).not.toHaveBeenCalled();
  expect(savedJobDefaults()).toEqual([]);
  await click("Save");
  expect(savedJobDefaults()).toEqual(["active"]);
  await open({ id: "43" });
  await click("Unlink issue-11");
  await click("Browse jobs");
  await click("Link issue-12");
  await click("Submit changelist");
  expect(confirm).toHaveBeenLastCalledWith("Fixture", { fingerprint: "snapshot", links: [{ id: "issue-12", status: "active" }] });
  await open({ id: "44", connection: { ...connection, client: "other" } });
  expect(button("Server default (verified)")).toBeTruthy();
});

it("blocks a stale description draft and a failed changelist read", async () => {
  await open({ savedDescription: "Old", description: "Draft" });
  expect(button("Submit changelist").disabled).toBe(true);
  expect(document.querySelector("textarea")?.value).toBe("Draft");
  api.changeJobs.mockRejectedValueOnce(new Error("Unavailable"));
  await open({ id: "43" });
  expect(button("Submit changelist").disabled).toBe(true);
  expect(document.querySelector('[role="alert"]')?.textContent).toContain("Could not load");
});

it("leaves the default changelist to Perforce", async () => {
  await open({ id: "default" });
  expect(api.changeJobs).not.toHaveBeenCalled();
  await click("Submit changelist");
  expect(confirm).toHaveBeenCalledWith("Fixture");
});

function submission(id = "42") {
  const request = { id, mode: "edit" as const, description: "Fixture", connection };
  const change = { ...request, user: "sample", client: "sample", status: "pending", time: 0, shelved: false,
    files: ["one", "two"].map(name => ({ depotPath: "//depot/" + name, localPath: name,
      action: "edit", rev: "2", shelved: false, binary: false, status: "edit", detail: "" })) };
  const submit = vi.fn(async () => true);
  const show = async (expanded = false, files = change.files, openedStream = false) => act(async () => root.render(
    <TooltipProvider>
      <P4ChangeDialog request={request} draft={{ request }} expanded={expanded} openedStream={openedStream}
        change={{ ...change, files, stream: openedStream ? { path: "//project/dev", baseChange: "1" } : null }}
        available openedCount={files.length} busy={false} onConfirm={confirm} onSubmitFiles={submit} onClose={close} />
    </TooltipProvider>,
  ));
  const box = (name: string) => document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
  return { show, submit, box, files: change.files };
}

it("keeps the selected files when expanding and requires consent for numbered partial submission", async () => {
  const { show, submit, box } = submission();
  await show(false);
  await act(async () => box("//depot/two").click());
  await show(true);
  expect(box("//depot/two").checked).toBe(false);
  expect(box("Select all files to submit").indeterminate).toBe(true);
  expect(button("Submit changelist").disabled).toBe(true);
  await act(async () => document.querySelector<HTMLInputElement>('label input[type="checkbox"]')!.click());
  await click("Submit changelist");
  expect(submit).toHaveBeenCalledExactlyOnceWith("Fixture", expect.objectContaining({ fingerprint: "snapshot" }), {
    expectedPaths: ["//depot/one", "//depot/two"], expectedActions: ["edit", "edit"],
    selectedPaths: ["//depot/one"], moveUncheckedToDefault: true,
  });
  expect(confirm).not.toHaveBeenCalled();
});

it("requires review when an edit becomes a deletion at the same default path", async () => {
  const { show, files, submit } = submission("default");
  await show();
  await show(false, [{ ...files[0], action: "delete" }, files[1]]);
  expect(button("Submit changelist").disabled).toBe(true);
  await click("Update list");
  await click("Submit changelist");
  expect(submit).toHaveBeenCalledWith("Fixture", undefined, expect.objectContaining({
    expectedActions: ["delete", "edit"], expectedPaths: ["//depot/one", "//depot/two"],
  }));
});

const refreshed = {
  description: "Fixture", links: [{ id: "issue-11", status: "same" }], fingerprint: "fresh",
  statuses: ["active", "verified", "resolved", "same"], defaultStatus: "verified",
};

it("retries a rejected shelf submit with the fingerprint of the matching persisted draft", async () => {
  const request = { id: "42", mode: "submitShelf" as const, description: "Fixture", connection };
  const change = { ...request, user: "sample", client: "sample", status: "pending", time: 0, shelved: true,
    files: [], shelfFingerprint: "shelf" };
  await act(async () => root.render(<TooltipProvider>
    <P4ChangeDialog request={request} change={change} shelf={{ status: "ready", detail: change }}
      available openedCount={0} shelved busy={false} onConfirm={confirm} onClose={close} />
  </TooltipProvider>));
  await click("Unlink issue-11");
  confirm.mockResolvedValueOnce(false);
  api.changeJobs.mockResolvedValueOnce({ ...refreshed, links: [] });
  await click("Submit shelved");
  expect(close).not.toHaveBeenCalled();
  expect(confirm).toHaveBeenCalledOnce();
  await click("Submit shelved");
  expect(confirm).toHaveBeenLastCalledWith("Fixture", { fingerprint: "fresh", links: [] });
});

it("refreshes the form without losing edits or extending consent to new files", async () => {
  const { show, files, submit, box } = submission();
  await show();
  const field = document.querySelector<HTMLTextAreaElement>("form[data-change-editor] textarea")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(field, "Revised");
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await click("Unlink issue-11");
  await act(async () => box("//depot/two").click());
  const consent = () => document.querySelector<HTMLInputElement>('label input[type="checkbox"]')!;
  await act(async () => consent().click());
  await show(false, [...files, { ...files[0], depotPath: "//depot/three", action: "add" }]);
  api.changeJobs.mockResolvedValueOnce(refreshed);
  await click("Update list");
  expect(consent().checked).toBe(false);
  expect(button("Submit changelist").disabled).toBe(true);
  await act(async () => consent().click());
  await click("Submit changelist");
  expect(submit).toHaveBeenCalledWith("Revised", { fingerprint: "fresh", links: [] }, expect.objectContaining({
    selectedPaths: ["//depot/one"], expectedActions: ["edit", "edit", "add"], moveUncheckedToDefault: true,
  }));
});

it.each([{ description: "Remote" }, { links: [] }, { links: [{ id: "issue-11", status: "active" }] }])(
  "blocks refreshing over unrelated server edits: %j", async edits => {
    const { show, files, submit } = submission();
    await show();
    await click("Unlink issue-11");
    await show(false, files.slice(0, 1));
    api.changeJobs.mockResolvedValueOnce({ ...refreshed, ...edits });
    await click("Update list");
    expect(button("Save").disabled).toBe(true);
    expect(button("Submit changelist").disabled).toBe(true);
    expect(submit).not.toHaveBeenCalled();
  },
);

it("allows explicit whole-change selection when a stream appears after a partial selection", async () => {
  const { show, files, submit, box } = submission();
  await show();
  await act(async () => box("//depot/two").click());
  await show(false, files, true);
  await click("Update list");
  expect(button("Submit changelist").disabled).toBe(true);
  await click("Select all files to submit");
  await click("Submit changelist");
  expect(submit).toHaveBeenCalledWith("Fixture", expect.anything(), expect.objectContaining({
    selectedPaths: ["//depot/one", "//depot/two"], expectedStream: "//project/dev",
  }));
});

it("keeps a mirrored issue title visible while refreshing, then replaces it with the new title", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  await open();
  await act(async () => root.render(null));
  vi.setSystemTime(Date.now() + 31_000);
  const finish = pendingSearch();
  await open();
  expect(button("View job issue-11").nextElementSibling?.textContent).toBe("Previous issue");
  expect(api.searchJobs).toHaveBeenCalledTimes(2);
  await act(async () => finish({ jobs: [{ id: "issue-11", description: "Updated title", status: "open" }], more: false }));
  expect(button("View job issue-11").nextElementSibling?.textContent).toBe("Updated title");
  await act(async () => invalidateJobs(connection, "account", "access"));
  expect(document.body.textContent).not.toContain("Updated title");
  expect(api.searchJobs).toHaveBeenCalledTimes(2);
});
