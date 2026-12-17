// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import App from "./App";

const events = vi.hoisted(() => ({ listen: vi.fn(), error: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: events.listen }));
vi.mock("sonner", () => ({ toast: { error: events.error } }));
vi.mock("@/state/workspace-context", () => ({ useWorkspacePick: () => ({ prefs: { language: "en" }, loading: true }) }));
vi.mock("@/components/app-header", () => ({ AppHeader: () => null }));
vi.mock("@/components/app-sidebar", () => ({ AppSidebar: () => null }));
vi.mock("@/components/command-palette", () => ({ CommandCenter: () => null }));
vi.mock("@/components/welcome-screen", () => ({ WelcomeScreen: () => null }));
vi.mock("@/components/skeletons", () => ({ WorkspaceSkeleton: () => null }));
vi.mock("@/lib/p4", () => ({ isP4Missing: () => false, subscribeP4Availability: () => () => {} }));

it("reports tool errors once at the app root and releases late StrictMode subscriptions", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.createElement("div"));
  const handlers = new Set<(event: { payload: { message: string } }) => void>();
  let resolve!: () => void;
  const ready = new Promise<void>(done => { resolve = done; });
  events.listen.mockImplementation(async (name, handler) => {
    if (name === "tool-error") handlers.add(handler);
    await ready;
    return () => handlers.delete(handler);
  });
  await act(async () => root.render(<StrictMode><App /></StrictMode>));
  for (const handler of handlers) handler({ payload: { message: "Tool exited" } });
  await act(async () => root.unmount());
  resolve();
  await ready;
  await Promise.resolve();
  expect(events.error).toHaveBeenCalledExactlyOnceWith("Tool exited");
  expect(handlers.size).toBe(0);
});
