import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { t, useTranslation } from "@/i18n";
import type { JumpTarget } from "@/lib/p4-navigation";
import { Component, lazy, Suspense, useState, type ReactNode } from "react";
import { WorkspaceSkeleton } from "@/components/skeletons";
import { P4Offline } from "./p4-offline";
import { FocusProvider } from "./focus-tabs";
import { DiffTabHost } from "./p4-diff-tab";
import { Button } from "@/components/ui/button";
import { useWorkspacePick } from "@/state/workspace-context";
import { useP4Pick } from "@/state/p4-context";

const P4Shelves = lazy(() => import("@/components/p4/p4-shelves").then(module => ({default: module.P4Shelves})));
const P4Files = lazy(() => import("@/components/p4/p4-files").then((module) => ({ default: module.P4Files })));
const P4Pending = lazy(() => import("@/components/p4/p4-pending").then((module) => ({ default: module.P4Pending })));
const P4Submitted = lazy(() => import("@/components/p4/p4-submitted").then((module) => ({ default: module.P4Submitted })));

export function P4Workspace() {
  useTranslation();
  const { view, error, connection, reconnect, offline, workOffline } = useP4Pick(["view", "error", "connection", "reconnect", "offline", "workOffline"]);
  const [jump, setJump] = useState<JumpTarget | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const { setOpenPanel } = useWorkspacePick(["setOpenPanel"]);

  const [session, setSession] = useState({ connection, key: 0 });
  if (session.connection !== connection) {
    setJump(null);
    setSession({ connection, key: session.key + 1 });
  }

  if (offline) return <P4Offline />;
  if (!connection && !error) return <WorkspaceSkeleton />;

  if (!connection) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="max-w-sm text-center">
          <p role={error ? "alert" : undefined} className="text-sm text-muted-foreground">
            {error || t("p4.thisWorkspaceIsNotConnected")}
          </p>
          <div className="mt-4 flex justify-center gap-2">
            <Button type="button" variant="outline" onClick={workOffline}>{t("p4.workOffline")}</Button>
            <Button type="button" onClick={() => setOpenPanel("settings")}>{t("p4.settings")}</Button>
            <Button type="button" variant="outline" onClick={reconnect}>{t("p4.tryAgain")}</Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div key={session.key} className="flex h-full min-h-0 flex-col">
      <FocusProvider connection={connection}>
      <DiffTabHost view={view}>
        <Suspense fallback={<WorkspaceSkeleton />}>
          <P4Files onJump={setJump}>
            {view === "workspace" ? null : <P4ViewBoundary key={view}>
              {view === "shelves" ? <P4Shelves /> : view === "submitted" ? <P4Submitted jump={jump?.view === "submitted" ? jump.change : undefined} onJumpHandled={() => setJump(null)} /> : (
                <ResizablePanelGroup orientation="vertical">
                  <ResizablePanel id="pending-pane" minSize="200px">
                    <P4Pending jump={jump?.view === "pending" ? jump.change : undefined} onJumpHandled={() => setJump(null)} showHistory={showHistory} onToggleHistory={() => setShowHistory(!showHistory)} />
                  </ResizablePanel>
                  {showHistory && <>
                    <ResizableHandle withHandle />
                    <ResizablePanel id="history-pane" defaultSize="45%" minSize="200px">
                      <Suspense fallback={<WorkspaceSkeleton />}><P4Submitted /></Suspense>
                    </ResizablePanel>
                  </>}
                </ResizablePanelGroup>
              )}
            </P4ViewBoundary>}
          </P4Files>
        </Suspense>
      </DiffTabHost>
      </FocusProvider>
    </div>
  );
}

class P4ViewBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div role="alert" className="flex h-full flex-col items-center justify-center gap-3 p-4 text-sm">
        {t("p4.viewFailed")}
        <Button variant="outline" onClick={() => this.setState({ failed: false })}>{t("p4.tryAgain")}</Button>
      </div>
    );
  }
}
