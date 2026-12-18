// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { P4Header } from "@/components/p4/p4-header";
import { TooltipProvider } from "@/components/ui/tooltip";
import { setLanguagePreference } from "@/i18n";
const sync = vi.fn();
const workspace = {
  busy: false,
  offline: false,
  reconnectAndReview: vi.fn(),
  disconnected: false,
  reconcile: vi.fn(),
  openClean: vi.fn(),
  openIntegration: vi.fn(),
  setWorkspaceOpen: vi.fn(),
  setConnectionOpen: vi.fn(),
};
vi.mock("@/state/p4-context", () => ({ useP4: () => ({ connection: { client: "example" }, ...workspace, sync }) }));
let root: Root, container: HTMLDivElement;
async function render() { await act(async () => root.render(<TooltipProvider><P4Header /></TooltipProvider>)); }
beforeEach(() => { Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true }); setLanguagePreference("en"); vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} }); vi.clearAllMocks(); container = document.createElement("div"); document.body.append(container); root = createRoot(container); });
afterEach(async () => { workspace.busy = false; await act(async () => root.unmount()); container.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

it("exposes each workspace action directly and disables it while busy", async () => {
  const actions = [
    ["Reconcile offline changes", workspace.reconcile, []],
    ["Clean workspace", workspace.openClean, []],
    ["Merge / Integrate", workspace.openIntegration, []],
    ["Edit workspace", workspace.setWorkspaceOpen, [true]],
    ["Edit connection", workspace.setConnectionOpen, [true]],
  ] as const;
  await render();
  for (const [label, action, args] of actions) {
    const button = container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
    await act(async () => button.click());
    expect(action).toHaveBeenCalledExactlyOnceWith(...args);
  }
  workspace.busy = true;
  await render();
  for (const [label] of actions) {
    expect(container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)?.disabled).toBe(true);
  }
});
it("keeps Get Latest disabled without a selection", async () => {
  await render();
  const getLatest = container.querySelector<HTMLButtonElement>('button[aria-label="Get latest"]')!;
  expect(getLatest.disabled).toBe(true);
  await act(async () => getLatest.click());
  expect(sync).not.toHaveBeenCalled();
});

it("keeps the toolbar in place while disconnected and disables server actions offline", async () => {
  const buttons = () => [...container.querySelectorAll("button")];
  await render();
  const before = buttons().map(button => button.getAttribute("aria-label"));
  try {
    workspace.disconnected = true;
    await render();
    expect(buttons().map(button => button.getAttribute("aria-label"))).toEqual(before);
    expect(buttons().filter(button => !button.disabled).map(button => button.getAttribute("aria-label"))).toEqual(["Refresh", "Work offline"]);
    workspace.offline = true;
    await render();
    const enabled = buttons().filter(button => !button.disabled);
    expect(enabled.map(button => button.textContent)).toEqual(["Go online"]);
    await act(async () => enabled[0].click());
    expect(workspace.reconnectAndReview).toHaveBeenCalledOnce();
    workspace.busy = true;
    await render();
    expect(buttons().every(button => button.disabled)).toBe(true);
    expect(container.querySelector('[role="status"]')?.textContent).toBe("Offline");
  } finally {
    workspace.offline = workspace.disconnected = false;
  }
});
