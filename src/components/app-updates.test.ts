import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { UpdatesSettingsView } from "./app-updates";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { UpdateSnapshot } from "@/state/app-updates";

const available: UpdateSnapshot = {
  revision: 1, status: "available", request: null, lastRequest: "check", notice: null,
  update: { version: "0.1.6", currentVersion: "0.1.5", notes: "## Improvements\n\nReview changes.", publishedAt: null },
  downloadedBytes: 0, totalBytes: null, error: null,
};

function render(state: UpdateSnapshot) {
  return renderToStaticMarkup(createElement(TooltipProvider, null, createElement(UpdatesSettingsView, { state, onCheck() {}, onInstall() {}, onRestart() {} })));
}

describe("update settings", () => {
  it("keeps a failed startup check visible and offers a manual download", () => {
    const html = render({ ...available, status: "error", update: null, error: "HTTP 504", lastRequest: "check" });
    expect(html).toContain('role="alert"');
    expect(html).toContain("Update check failed");
    expect(html).toContain("Download manually");
    expect(html).not.toContain("Update and restart</button>");
  });

  it("shows the available version and expanded release notes beside its update action", () => {
    const html = render(available);
    expect(html).toContain("Download update</button>");
    expect(html).not.toContain("Update and restart</button>");
    expect(html).toContain("v0.1.6</h4>");
    expect(html).toContain('aria-label="Release notes"');
    expect(html).not.toContain("<details");
    expect(render({ ...available, status: "ready" })).toContain("Update and restart</button>");
  });

  it("blocks restart during workspace activity and checks while offline", () => {
    const view = (offline: boolean) => renderToStaticMarkup(createElement(TooltipProvider, null,
      createElement(UpdatesSettingsView, { state: { ...available, status: "ready" }, offline, blocked: true,
        onCheck() {}, onInstall() {}, onRestart() {} })));
    expect(view(false)).toContain("Finish active operations");
    expect(view(false)).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<button)[\s\S])*?Update and restart<\/button>/);
    expect(view(true)).toContain("Reconnect to check");
    expect(view(true)).toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*?Check for updates<\/button>/);
  });

  it("keeps release details while an installation is in progress and disables another install", () => {
    const html = render({ ...available, status: "ready", request: "install", lastRequest: "install" });
    expect(html).toContain("v0.1.6</h4>");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>[\s\S]*?Update and restart<\/button>/);
    expect(html).toContain('role="status"');
  });

  it("does not offer installation after success or invent a release when already current", () => {
    const installed = render({ ...available, status: "installed", lastRequest: "install" });
    expect(installed).not.toContain("Update and restart</button>");
    expect(installed).toContain("Restart p4rrot</button>");
    const current = render({ ...available, status: "current", update: null });
    expect(current).not.toContain("v0.1.6");
    expect(current).not.toContain('aria-label="Release notes"');
  });
});
