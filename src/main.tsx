import { UpdatesProvider } from "@/components/app-updates";
import { WorkspaceProvider } from "@/state/workspace-context";
import React from "react";
import { isTauri } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { installAppZoom } from "@/lib/app-zoom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { P4TreeCacheProvider } from "@/components/p4/p4-tree-cache";
import ReactDOM from "react-dom/client";
import App from "./App";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { P4DialogHost } from "@/components/p4/p4-dialog-host";
import { P4Provider } from "@/state/p4-context";
import { isPlatformModifier } from "@/lib/shortcuts";
import "@fontsource-variable/inter";
import "./index.css";
import "@/i18n";

if (isTauri()) {
  const webview = getCurrentWebview();
  const dispose = installAppZoom(factor => webview.setZoom(factor));
  import.meta.hot?.dispose(dispose);
}

document.addEventListener(
  "keydown",
  (event) => {
    if (isWebViewShortcut(event)) event.preventDefault();
  },
  true,
);

function isWebViewShortcut(event: KeyboardEvent) {
  if (event.key === "F3" || event.key === "F7") return true;
  if (event.altKey && (event.key === "ArrowLeft" || event.key === "ArrowRight")) return true;
  if (!isPlatformModifier(event) || event.altKey || event.shiftKey) return false;
  switch (event.key.toLowerCase()) {
    case "f":
    case "p":
    case "g":
    case "r":
    case "s":
    case "u":
    case "n":
    case "t":
    case "h":
    case "j":
    case "d":
    case "l":
      return true;
    default:
      return false;
  }
}

// Runs on the way back up, after the app's own menus have opened. Preventing
// the default earlier makes those menus treat the event as already handled.
// Editable fields keep the native cut, copy, and paste menu.
document.addEventListener("contextmenu", (event) => {
  const node = event.target instanceof Node ? event.target : null;
  const element = node instanceof Element ? node : (node?.parentElement ?? null);
  if (element?.closest("input, textarea, select, [contenteditable='true']")) return;
  event.preventDefault();
});

const fileWindow = isTauri() && getCurrentWindow().label.startsWith("file-view-");
const FileWindow = React.lazy(() => import("./components/p4/p4-file-window"));

ReactDOM.createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    <ThemeProvider>
      <TooltipProvider>
        {fileWindow ? <React.Suspense><FileWindow /></React.Suspense> : <WorkspaceProvider>
          <P4Provider>
            <P4TreeCacheProvider><UpdatesProvider><App /></UpdatesProvider></P4TreeCacheProvider>
            <Toaster position="bottom-right" />
            <P4DialogHost />
          </P4Provider>
        </WorkspaceProvider>}
      </TooltipProvider>
    </ThemeProvider>
  </React.StrictMode>,
);
