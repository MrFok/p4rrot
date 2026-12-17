// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { saveShortcuts } from "@/lib/p4-shortcuts";
import { CommandCenter } from "./command-palette";

const refresh = vi.fn();
vi.mock("@/state/p4-context", () => ({ useP4: () => ({ refresh }) }));
vi.mock("@/state/use-perforce-navigation", () => ({ usePerforceNavigation: () => ({}) }));
vi.mock("@/state/use-workspace-actions", () => ({
  useWorkspaceActions: () => ({ activeTabId: "a", tabs: [{ id: "a", kind: "repo", vcs: "perforce", path: "/repo" }] }),
}));
vi.mock("@/state/workspace-context", () => ({ useWorkspacePick: () => ({ prefs: {}, recents: [] }) }));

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
