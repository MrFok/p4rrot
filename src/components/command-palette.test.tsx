// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { saveShortcuts, setShortcut } from "@/lib/p4-shortcuts";
import { onWorkspaceAction } from "@/lib/p4-navigation";
import { CommandCenter } from "./command-palette";
import { DiffTabContext, DiffTabHost } from "./p4/p4-diff-tab";
import { useDiffShortcut } from "./p4/use-diff-shortcut";
import { SyncSelectionProvider, useSyncTargets } from "@/state/p4-sync-selection";

const refresh = vi.fn();
const sync = vi.fn();
const connection = { root: "/repo", client: "sample", user: "alex", port: "example.test:1666", server: "", stream: null, charset: "" };
const setOpenPanel = vi.fn();
const state = { view: "pending", openPanel: "" };
vi.mock("@/state/p4-context", () => ({ useP4: () => ({ refresh, sync, view: state.view, connection }) }));
vi.mock("./p4/p4-read-only-diff", () => ({ ReadOnlyDiff: () => <div>Snapshot</div> }));
vi.mock("@/state/use-perforce-navigation", () => ({ usePerforceNavigation: () => ({}) }));
vi.mock("@/state/use-workspace-actions", () => ({
  useWorkspaceActions: () => ({ activeTabId: "a", tabs: [{ id: "a", kind: "repo", vcs: "perforce", path: "/repo" }] }),
}));
vi.mock("@/state/workspace-context", () => ({
  useWorkspacePick: () => ({ prefs: {}, recents: [], setOpenPanel, openPanel: state.openPanel }),
  useWorkspaceSelect: () => ({}),
}));

function DiffPane({ onDiff, children }: { onDiff: () => void; children?: React.ReactNode }) {
  return <div {...useDiffShortcut(onDiff)}><button />{children}</div>;
}

it.each([false, true])("routes diff once to the last active pane (command center: %s)", async withCenter => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const workspace = vi.fn(), pending = vi.fn(), nextSelection = vi.fn();
  const render = (onDiff?: () => void) => act(async () => root.render(<>
    <DiffPane onDiff={workspace}>{onDiff && <DiffPane onDiff={onDiff} />}</DiffPane>
    {withCenter && <CommandCenter />}
  </>));
  function press(target: EventTarget = window, options: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true, cancelable: true, ...options });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }
  try {
    await render(pending);
    const [tree, files] = host.querySelectorAll("button");
    files.focus();
    press(files, { cancelable: false });
    expect(pending).toHaveBeenCalledTimes(1);
    expect(workspace).not.toHaveBeenCalled();
    tree.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(press()).toBe(true);
    press(window, { repeat: true });
    expect(workspace).toHaveBeenCalledTimes(1);
    files.click();
    await render(nextSelection);
    const editor = host.appendChild(document.createElement("textarea"));
    expect(press(editor)).toBe(false);
    editor.focus();
    expect(press()).toBe(false);
    editor.remove();
    for (const role of ["menu", "dialog", "alertdialog"]) {
      host.setAttribute("role", role);
      expect(press()).toBe(false);
    }
    host.removeAttribute("role");
    expect(press(window, { isComposing: true })).toBe(false);
    await act(async () => setShortcut("diff", { key: "F8" }));
    expect(press()).toBe(false);
    expect(press(window, { key: "F8", ctrlKey: false })).toBe(true);
    await render();
    press(window, { key: "F8", ctrlKey: false });
    expect(nextSelection).toHaveBeenCalledTimes(1);
    expect(pending).toHaveBeenCalledTimes(1);
    expect(workspace).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    saveShortcuts(null);
  }
});

it("routes review once and applies palette remaps without capturing typing or menu keys", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const review = vi.fn();
  const unsubscribe = onWorkspaceAction("submit", review);
  function press(key: string, target: HTMLElement = host, options: KeyboardEventInit = {}) {
    const event = new KeyboardEvent("keydown", { key, ctrlKey: key.length === 1, bubbles: true, cancelable: true, ...options });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }
  try {
    await act(async () => root.render(<CommandCenter />));
    const editor = document.createElement("div");
    editor.setAttribute("contenteditable", "true");
    const child = editor.appendChild(document.createElement("span"));
    host.append(editor);
    const form = host.appendChild(document.createElement("form"));
    form.setAttribute("data-change-editor", "");
    const footer = form.appendChild(document.createElement("button"));
    const save = vi.fn();
    form.addEventListener("keydown", save);
    for (const target of [child, host.appendChild(document.createElement("textarea")), footer]) {
      expect(press("s", target)).toBe(false);
      expect(press("k", target)).toBe(false);
    }
    expect(save).toHaveBeenCalledTimes(2);
    footer.focus();
    expect(press("s")).toBe(false);
    footer.blur();
    host.setAttribute("role", "menu");
    expect(press("F1")).toBe(false);
    host.removeAttribute("role");
    expect(press("s", host, { isComposing: true })).toBe(false);
    expect(press("s")).toBe(true);
    press("s", host, { repeat: true });
    expect(review).toHaveBeenCalledTimes(1);
    await act(async () => setShortcut("palette", { key: "F8" }));
    expect(press("F1")).toBe(false);
    expect(press("k")).toBe(false);
    expect(press("F8")).toBe(true);
    press("F8", host, { repeat: true });
    expect(setOpenPanel).toHaveBeenCalledExactlyOnceWith("palette");
  } finally {
    unsubscribe();
    await act(async () => root.unmount());
    host.remove();
    saveShortcuts(null);
  }
});

it.each(["workspace", "pending"])("suspends hidden %s commands only while a pinned preview is active", async view => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const action = vi.fn();
  const unsubscribe = onWorkspaceAction(view === "workspace" ? "checkout" : "submit", action);
  const key = view === "workspace" ? "e" : "s";
  const scroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  state.view = view;
  const render = () => act(async () => root.render(<>
    <DiffTabHost view={view}>
      <DiffTabContext.Consumer>{pin => <button onClick={() => pin!({
        diff: { path: "sample.ts", oldPath: null, binary: false, truncated: false, lines: [] },
      })}>Pin</button>}</DiffTabContext.Consumer>
    </DiffTabHost>
    <CommandCenter />
  </>));
  function press(key: string) {
    const event = new KeyboardEvent("keydown", { key, ctrlKey: true, cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  }
  try {
    await render();
    await act(async () => host.querySelector("button")!.click());
    expect(host.textContent).toContain("Snapshot");
    for (const chord of [key, "d", "0", "9"]) expect(press(chord)).toBe(false);
    expect(action).not.toHaveBeenCalled();
    state.openPanel = "palette";
    await render();
    const results = document.querySelector('[role="listbox"]')!.textContent;
    expect(results).toContain("Refresh workspace");
    for (const label of ["Show diffs side by side", "Jump to changelist", "Diff selected files", "Check out", "Submit changelist"]) {
      expect(results).not.toContain(label);
    }
    state.openPanel = "";
    await render();
    await act(async () => host.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
    expect(press(key)).toBe(true);
    expect(action).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
    state.view = "pending";
    state.openPanel = "";
    HTMLElement.prototype.scrollIntoView = scroll;
    await act(async () => root.unmount());
    host.remove();
  }
});

it("routes the Get Latest shortcut only to a mounted selection", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const paths = ["//depot/selected/..."];
  function Folder() {
    useSyncTargets(connection, paths);
    return null;
  }
  const render = (selected: boolean) => act(async () => root.render(<SyncSelectionProvider>
    {selected && <Folder />}<CommandCenter />
  </SyncSelectionProvider>));
  const press = () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "g", ctrlKey: true, shiftKey: true, cancelable: true }));
  try {
    await render(false);
    press();
    expect(sync).not.toHaveBeenCalled();
    await render(true);
    press();
    expect(sync).toHaveBeenCalledExactlyOnceWith(paths);
    await render(false);
    press();
    expect(sync).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
});

it("only consumes active shortcuts outside editable controls and overlays", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  function press(target: HTMLElement, key: string) {
    const event = new KeyboardEvent("keydown", { key, ctrlKey: key === "0", bubbles: true, cancelable: true });
    target.dispatchEvent(event);
    return event.defaultPrevented;
  }
  try {
    await act(async () => root.render(<CommandCenter />));
    for (const tag of ["input", "textarea", "select"]) {
      const input = document.createElement(tag);
      host.append(input);
      expect(press(input, "F5")).toBe(false);
      expect(press(input, "0")).toBe(false);
    }
    for (const role of ["menu", "dialog"]) {
      host.setAttribute("role", role);
      expect(press(host, "F5")).toBe(false);
      expect(press(host, "0")).toBe(false);
    }
    host.removeAttribute("role");
    expect(press(host, "F5")).toBe(true);
    await act(async () => {
      saveShortcuts('<Shortcut command="Refresh" key="F8"/><Shortcut command="Workspace" key="F9"/>');
    });
    expect(press(host, "F5")).toBe(false);
    expect(press(host, "0")).toBe(false);
    expect(press(host, "F8")).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    saveShortcuts(null);
  }
});
