import { lazy, Suspense, useEffect, useSyncExternalStore } from "react";
import { listen } from "@tauri-apps/api/event";
import { toast } from "sonner";
import { setLanguagePreference, t, useTranslation } from "@/i18n";
import { CircleAlertIcon } from "lucide-react";
import { AppHeader } from "@/components/app-header";
import { AppSidebar } from "@/components/app-sidebar";
import { CommandCenter } from "@/components/command-palette";
import { WelcomeScreen } from "@/components/welcome-screen";
import { WorkspaceSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { isP4Missing, subscribeP4Availability } from "@/lib/p4";
import { useWorkspacePick } from "@/state/workspace-context";
import { WELCOME_TAB_ID } from "@/state/session";

const P4Workspace = lazy(() => import("@/components/p4/p4-workspace").then((module) => ({ default: module.P4Workspace })));

export default function App() {
  const { prefs } = useWorkspacePick(["prefs"]);
  useEffect(() => { setLanguagePreference(prefs.language); }, [prefs.language]);
  useEffect(() => {
    let active = true;
    const subscription = listen<{ message: string }>("tool-error", ({ payload }) => {
      if (active) toast.error(payload.message);
    });
    return () => {
      active = false;
      void subscription.then(unlisten => unlisten());
    };
  }, []);
  const { activeTabId, loading } = useWorkspacePick(["activeTabId", "loading"]);

  return (
    <div className="relative flex h-full min-h-0 flex-col bg-background">
      <AppHeader />
      <MissingToolsBanner />
      <div className="flex min-h-0 flex-1">
        <AppSidebar />
        <div className="min-h-0 min-w-0 flex-1">
          <Suspense fallback={<WorkspaceSkeleton />}>
            {loading ? <WorkspaceSkeleton /> : activeTabId === WELCOME_TAB_ID ? (
              <WelcomeScreen />
            ) : (
              <P4Workspace key={activeTabId} />
            )}
          </Suspense>
        </div>
      </div>
      <CommandCenter />
    </div>
  );
}

function MissingToolsBanner() {
  useTranslation();
  const { setOpenPanel } = useWorkspacePick(["setOpenPanel"]);
  const p4Missing = useSyncExternalStore(subscribeP4Availability, isP4Missing, isP4Missing);
  if (!p4Missing) return null;
  return (
    <div
      role="alert"
      className="flex shrink-0 items-center gap-3 border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-sm text-destructive"
    >
      <CircleAlertIcon className="size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <p>{t("desktop.dependencies.p4Missing")}</p>
      </div>
      <Button type="button" size="sm" onClick={() => setOpenPanel("settings")}>
        {t("common.settings")}</Button>
    </div>
  );
}
