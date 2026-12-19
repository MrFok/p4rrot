// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { setLanguagePreference } from "@/i18n";
import { P4Workspace } from "./p4-workspace";

const model = vi.hoisted(() => ({ view: "submitted", connection: { client: "sample", user: "alice", root: "/project", port: "example:1666", server: "example", charset: "", stream: null }, fail: true }));
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => model }));
vi.mock("@/state/workspace-context", () => ({ useWorkspacePick: () => ({}) }));
vi.mock("./p4-files", () => ({
  P4Files: ({ children }: { children: ReactNode }) => <><nav>Workspace tree</nav>{children}</>,
}));
vi.mock("./p4-submitted", () => ({
  P4Submitted() {
    if (model.fail) throw new Error("History render failed");
    return <div>Change 12</div>;
  },
}));
vi.mock("./p4-shelves", () => ({ P4Shelves: () => <div>Shelf 13</div> }));

it("preserves navigation after a render failure and recovers on retry or a view change", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  const container = document.createElement("div");
  const caught = vi.fn();
  const root = createRoot(container, { onCaughtError: caught });
  const render = () => act(async () => root.render(<P4Workspace />));
  try {
    await render();
    expect(caught.mock.calls[0]?.[0].message).toBe("History render failed");
    expect(container.querySelector("nav")?.textContent).toBe("Workspace tree");
    const retry = container.querySelector<HTMLButtonElement>('[role="alert"] button');
    expect(retry?.textContent).toBe("Try again");
    model.fail = false;
    await act(async () => retry!.click());
    expect(container.textContent).toContain("Change 12");

    model.fail = true;
    await render();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    model.view = "shelves";
    await render();
    expect(container.textContent).toContain("Shelf 13");
    expect(container.querySelector('[role="alert"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
  }
});
