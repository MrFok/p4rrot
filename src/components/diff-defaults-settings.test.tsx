// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setLanguagePreference } from "@/i18n";
import { defaultPrefs } from "@/lib/prefs";
import { workspaceApi } from "@/lib/workspace";
import { p4ComparisonDiff } from "@/lib/p4-comparison";
import { WorkspaceProvider, useWorkspacePick } from "@/state/workspace-context";
import type { P4FileSource } from "@/types/p4";
import { DiffDefaultsSettings } from "./diff-defaults-settings";
import { P4Diff } from "./p4/p4-diff";
import { TooltipProvider } from "./ui/tooltip";

vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@/state/p4-context", () => ({ useP4Pick: () => ({ connection: null }) }));

const path = "//depot/notes.txt";
const diff = p4ComparisonDiff({ kind: "text", path, before: "before", after: "after" });
const base = { kind: "revision", depotPath: path, revision: "2" } as const;
const comparison: P4FileSource = { kind: "compare", request: { path, base, head: { kind: "workspace" } } };
let root: Root, container: HTMLDivElement;

function WorkspaceView({ source }: { source?: P4FileSource }) {
  const { prefs, prefsReady, updatePrefs } = useWorkspacePick(["prefs", "prefsReady", "updatePrefs"]);
  if (!prefsReady) return null;
  if (source) return <P4Diff fileSource={source} loading={false} diff={diff} empty="" />;
  return <DiffDefaultsSettings prefs={prefs} save={async patch => {
    await updatePrefs({ ...prefs, ...patch });
    return true;
  }} />;
}

async function render(source?: P4FileSource) {
  await act(async () => root.render(<WorkspaceProvider><TooltipProvider>
    <WorkspaceView source={source} />
  </TooltipProvider></WorkspaceProvider>));
}

const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  setLanguagePreference("en");
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(workspaceApi, "listRecents").mockResolvedValue([]);
  vi.spyOn(workspaceApi, "loadSession").mockResolvedValue({ openPaths: [], active: "welcome" });
  let saved = defaultPrefs;
  vi.spyOn(workspaceApi, "getPrefs").mockImplementation(async () => saved);
  vi.spyOn(workspaceApi, "setPrefs").mockImplementation(async prefs => { saved = prefs; return saved; });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  setLanguagePreference("system");
});

it("restores Settings choices across Pending, History and revision comparisons", async () => {
  await render();
  const layout = container.querySelector<HTMLButtonElement>("#diff-layout")!;
  expect(layout.textContent).toContain("Unified");
  await act(async () => layout.click());
  await act(async () => document.querySelector<HTMLButtonElement>('[data-choice-value="compact"]')!.click());
  await act(async () => container.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click());
  await act(async () => root.render(null));
  for (const source of [{ kind: "opened", path }, { kind: "revision", path, revision: "3" }, comparison] as const) {
    await render(source);
    expect(button("Compact").getAttribute("aria-pressed")).toBe("true");
    expect(button("Hide whitespace changes").getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector("[data-diff-review]")).not.toBeNull();
  }
});

it("starts comparisons unified and saves rapid toolbar edits without losing the layout", async () => {
  await render(comparison);
  expect(button("Side by side").getAttribute("aria-pressed")).toBe("false");
  await act(async () => {
    button("Side by side").click();
    button("Hide whitespace changes").click();
  });
  await act(async () => root.render(null));
  await render();
  expect(container.querySelector("#diff-layout")?.textContent).toContain("Side by side");
  expect(container.querySelector('[role="checkbox"]')?.getAttribute("aria-checked")).toBe("true");
});
