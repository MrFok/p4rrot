// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChangeContents } from "./p4-change-contents";

const file = {
  depotPath: "//depot/project/main.ts", localPath: "", status: "", detail: "", action: "edit",
  rev: "1", shelved: false, binary: false,
};
const change = {
  id: "42", description: "Example", client: "sample", user: "sample", time: 0,
  status: "pending", shelved: true, files: [file],
};
const update = vi.fn();
const storageKey = "p4rrot.columns.changeFiles.v1";
let host: HTMLDivElement, root: Root;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    if (this.hasAttribute("data-column-fill")) return 144;
    return this.textContent === "File" ? parseFloat(width("file")) || 200 : parseFloat(width("action")) || 96;
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  update.mockClear();
  localStorage.clear();
});

async function render(key = 1) {
  await act(async () => root.render(<ChangeContents key={key} mode="submit" change={change}
    shelf={{ status: "ready", detail: { ...change, files: [{ ...file, shelved: true }] } }}
    selection={{ checked: new Set([file.depotPath]), disabled: false, update }} />));
  return [...host.querySelectorAll<HTMLElement>('[role="separator"]')];
}

it("remembers the two review groups separately for each changelist and client", async () => {
  async function review(key: number, id = "42", client = "main") {
    const connection = { port: "example", user: "sam", client, root: "/sample", stream: null, server: "", charset: "" };
    await act(async () => root.render(<ChangeContents key={key} connection={connection} mode="edit" change={{ ...change, id }} />));
    return [...host.querySelectorAll<HTMLButtonElement>("button[aria-expanded]")];
  }
  const expanded = (buttons: HTMLButtonElement[]) => buttons.map(button => button.getAttribute("aria-expanded"));
  const [, shelf] = await review(1);
  await act(async () => shelf.click());
  expect(expanded(await review(2))).toEqual(["true", "false"]);
  expect(expanded(await review(3, "43"))).toEqual(["true", "true"]);
  expect(expanded(await review(4, "42", "other"))).toEqual(["true", "true"]);
  const [opened] = await review(5);
  await act(async () => opened.click());
  expect(expanded(await review(6))).toEqual(["false", "false"]);
});

function width(name: string) {
  return (host.firstElementChild as HTMLElement).style.getPropertyValue(`--${name}-width`);
}

async function press(handle: HTMLElement, key: string) {
  await act(async () => { handle.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })); });
}

it("shares file widths between opened and shelved tables, persists on release and rolls back canceled drags", async () => {
  const [handle, , shelfHandle] = await render();
  handle.setPointerCapture = vi.fn();
  async function pointer(type: string, clientX: number, pointerId = 1) {
    await act(async () => { handle.dispatchEvent(new PointerEvent(type, { clientX, pointerId, isPrimary: true, bubbles: true })); });
  }
  await pointer("pointerdown", 240);
  await pointer("pointermove", 269);
  await pointer("pointerup", 320, 2);
  expect(width("file")).toBe("229px");
  expect(localStorage.getItem(storageKey)).toBeNull();
  await pointer("pointercancel", 269);
  expect(width("file")).toBe("");
  await pointer("pointerdown", 240);
  await pointer("pointerup", 285);
  expect(width("file")).toBe("245px");
  await press(shelfHandle, "ArrowLeft");
  expect(width("file")).toBe("237px");
  await render(2);
  expect(width("file")).toBe("237px");
  expect(update).not.toHaveBeenCalled();
  expect(host.querySelector<HTMLInputElement>("tbody input")!.checked).toBe(true);
});

it("moves the Action divider in the pressed direction, reserves Folder space and restores defaults", async () => {
  const [, action] = await render();
  expect(action.tabIndex).toBe(0);
  expect(action.getAttribute("aria-label")).toBe("Resize Action column");
  expect(action.getAttribute("aria-valuenow")).toBe("96");
  await press(action, "ArrowLeft");
  expect(width("action")).toBe("104px");
  await press(action, "End");
  expect(width("action")).toBe("176px");
  await press(action, "Home");
  expect(width("action")).toBe("64px");
  await press(action, "Enter");
  expect(width("action")).toBe("");
  expect(localStorage.getItem(storageKey)).toBeNull();
});

it("ignores malformed and out-of-range preferences and works when storage rejects writes", async () => {
  localStorage.setItem(storageKey, "{");
  await render();
  localStorage.setItem(storageKey, JSON.stringify({ file: 99999, action: "90", other: 20 }));
  const [handle] = await render(2);
  expect(width("file")).toBe("");
  expect(width("action")).toBe("");
  expect(width("other")).toBe("");
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw new DOMException(); });
  await press(handle, "ArrowRight");
  expect(width("file")).toBe("208px");
});
