// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLanguagePreference } from "@/i18n";
import { chooseChoice } from "@/test/choose-choice";
import { TooltipProvider } from "@/components/ui/tooltip";
import { P4ChangeDialog, type ChangeDialogRequest } from "./p4-change-dialog";

const api = vi.hoisted(() => ({ changeJobs: vi.fn(), searchJobs: vi.fn(), jobDetail: vi.fn(), jobChanges: vi.fn(), describe: vi.fn() }));
vi.mock("@/lib/p4", () => ({ p4Api: api }));
const connection = { root: "/sample", port: "example.test:1666", user: "sample", client: "sample", charset: "", stream: null, server: "fixture" };
const close = vi.fn();
const confirm = vi.fn(async () => true);
let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  vi.clearAllMocks();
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
  await click("Browse jobs");
  expect(api.searchJobs).toHaveBeenCalledWith(connection, "");
  expect(button("Linked").disabled).toBe(true);
  const input = document.querySelector<HTMLInputElement>('input[type="search"]')!;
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
  expect(localStorage.length).toBe(0);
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
  expect(localStorage.length).toBe(0);
});

it("remembers the new-link default for this connection only after successful save", async () => {
  confirm.mockResolvedValueOnce(false);
  await open({ mode: "edit" });
  await chooseChoice(button("Server default (verified)"), "active");
  await click("Save");
  expect(close).not.toHaveBeenCalled();
  expect(localStorage.length).toBe(0);
  await click("Save");
  expect(localStorage.length).toBe(1);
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
