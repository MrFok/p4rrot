// @vitest-environment jsdom
import { act, useContext } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLanguagePreference } from "@/i18n";
import { p4Api } from "@/lib/p4";
import { DiffTabHost } from "./p4-diff-tab";
import { FocusContext, FocusPanel, FocusProvider } from "./focus-tabs";
import { Presets } from "./workspace-lists";

const connection = { root: "/project", user: "alice", client: "main", server: "example", port: "example:1666", stream: null, charset: "" };
let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  localStorage.clear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

function button(label: string) {
  return Array.from(document.querySelectorAll("button")).find(b => b.getAttribute("aria-label") === label || b.textContent?.startsWith(label));
}

async function click(label: string) {
  await act(async () => button(label)!.click());
}

async function save(name: string) {
  const input = document.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, name);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => document.querySelector<HTMLButtonElement>('[role="dialog"] button[type="submit"]')!.click());
}

it("restores named criteria by workspace and applies only on request", async () => {
  const apply = vi.fn();
  const submit = vi.fn();
  const render = (user: string) => act(async () => root.render(<form onSubmit={submit}>
    <Presets kind="submitted" connection={{ ...connection, user }} criteria={{ query: "texture", client: "build" }} apply={apply} />
  </form>));
  await render("alice");
  await click("Saved filters");
  await save("Assets");
  expect(submit).not.toHaveBeenCalled();
  await render("bob");
  await click("Saved filters");
  expect(button("Assets")).toBeUndefined();
  await render("alice");
  await click("Saved filters");
  await click("Rename Assets");
  await save("Models");
  expect(apply).not.toHaveBeenCalled();
  await click("Saved filters");
  await click("Models");
  expect(apply).toHaveBeenCalledWith(expect.objectContaining({ query: "texture", client: "build" }));
  await click("Saved filters");
  await click("Delete Models");
  expect(button("Models")).toBeUndefined();
});

it("keeps folder references through restart, expands on demand and removes only the reference", async () => {
  const list = vi.spyOn(p4Api, "listDir").mockRejectedValueOnce(new Error("missing")).mockResolvedValue([
    { path: "/project/art/image.png", name: "image.png", dir: false, status: "", detail: "", ignored: false },
  ]);
  const reveal = vi.fn();
  function Collection() {
    const focus = useContext(FocusContext)!;
    return <><button onClick={() => focus.add({ path: "/project/art", dir: true, mode: "workspace" })}>Collect</button>
      <FocusPanel connection={focus.connection} offline={false} reveal={reveal} /></>;
  }
  const render = (client: string) => act(async () => root.render(<FocusProvider connection={{ ...connection, client }}>
    <DiffTabHost view="workspace"><Collection /></DiffTabHost>
  </FocusProvider>));
  await render("main");
  await click("Collect");
  await save("Art");
  await click("Rename Art");
  await save("Images");
  await render("other");
  expect(button("Images")).toBeUndefined();
  await render("main");
  await click("Images");
  expect(list).not.toHaveBeenCalled();
  await click("/project/art");
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  await click("/project/art");
  expect(list).toHaveBeenCalledWith(connection, "art");
  await click("image.png");
  expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ path: "/project/art/image.png" }), "workspace");
  await click("Remove art from tab");
  await render("other");
  await render("main");
  expect(button("Images")).toBeUndefined();
  expect(list).toHaveBeenCalledTimes(2);
});

it("retains an unavailable file offline and reveals the original after it returns", async () => {
  const reveal = vi.fn();
  const list = vi.spyOn(p4Api, "offlineList").mockResolvedValueOnce([]).mockResolvedValueOnce([
    { path: "art/image.png", name: "image.png", dir: false, status: "", detail: "", ignored: false },
  ]);
  function Collection() {
    const focus = useContext(FocusContext)!;
    return <><button onClick={() => focus.add({ path: "/project/art/image.png", dir: false, mode: "workspace" })}>Collect</button>
      <FocusPanel connection={connection} offline reveal={reveal} /></>;
  }
  await act(async () => root.render(<FocusProvider connection={connection}><Collection /></FocusProvider>));
  await click("Collect");
  await save("Offline");
  expect(button("Depot")?.disabled).toBe(true);
  await click("/project/art/image.png");
  expect(document.querySelector('[role="alert"]')).not.toBeNull();
  expect(reveal).not.toHaveBeenCalled();
  await click("/project/art/image.png");
  expect(list).toHaveBeenCalledWith("/project", "art");
  expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ path: "/project/art/image.png" }), "workspace");
  expect(document.querySelector('[role="alert"]')).toBeNull();
});
