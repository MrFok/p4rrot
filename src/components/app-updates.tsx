import { formatNumber, t, useTranslation } from "@/i18n";
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useP4Pick } from "@/state/p4-context";
import { useActivities } from "@/state/activity-context";
import { useHistoryCache } from "./p4/p4-tree-cache";
import { useWorkspacePick } from "@/state/workspace-context";
import { updaterApi } from "@/lib/updater";
import { Checkbox } from "@/components/ui/checkbox";
import { isTauri } from "@tauri-apps/api/core";
import { MegaphoneIcon, ArrowDownToLineIcon, CheckIcon, ExternalLinkIcon, RefreshCwIcon, RotateCwIcon, XIcon } from "lucide-react";
import { Popover } from "radix-ui";
import { version } from "../../package.json";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { HoverTip } from "@/components/ui/tooltip";
import { updateBusy, type UpdateSnapshot } from "@/state/app-updates";
import { appUpdates, useAppUpdates } from "@/state/use-app-updates";
import { errorMessage, gitApi } from "@/lib/git";

type NotesRenderer = typeof import("@/components/release-notes").default;
let cachedNotesRenderer: NotesRenderer | null = null;

function openReleaseNoteLink(url: string) {
  void gitApi.openExternalUrl(url).catch((error: unknown) => toast.error(errorMessage(error)));
}

function versionLabel(value: string) {
  return `v${value.replace(/^v/, "")}`;
}

function statusLabel(state: UpdateSnapshot) {
  if (state.request === "restart") return t("desktop.appUpdates.restarting_rebaseraven");
  if (state.request === "check" || state.status === "checking") return t("desktop.appUpdates.checking_for_updates");
  switch (state.status) {
    case "current": return t("desktop.appUpdates.you_are_up_to_date");
    case "available": return t("desktop.appUpdates.availableVersion", { version: versionLabel(state.update?.version ?? "") });
    case "downloading": {
      const downloaded = formatNumber(state.downloadedBytes / 1_048_576, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      return state.totalBytes
        ? t("desktop.appUpdates.downloadingTotal", { downloaded, total: formatNumber(state.totalBytes / 1_048_576, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) })
        : t("desktop.appUpdates.downloading", { downloaded });
    }
    case "installing": return t("desktop.appUpdates.installing_update_rebaseraven_may_close_to_finish_installation");
    case "installed": return t("desktop.appUpdates.update_installed_restart_rebaseraven_when_your_work_is");
    case "error": return t("desktop.appUpdates.the_update_could_not_be_completed");
    default: return state.request === "install" ? t("desktop.appUpdates.preparing_update") : t("desktop.appUpdates.check_for_a_new_version");
  }
}

const Updates = createContext<{
  enabled: boolean;
  offline: boolean;
  blocked: boolean;
  canRestart: () => boolean;
} | null>(null);

function subscribeOnline(notify: () => void) {
  window.addEventListener("online", notify);
  window.addEventListener("offline", notify);
  return () => {
    window.removeEventListener("online", notify);
    window.removeEventListener("offline", notify);
  };
}

export function UpdatesProvider({ children }: { children: ReactNode }) {
  const [enabled, setEnabled] = useState(false);
  const interacted = useRef(false);
  const { offline, disconnected, busy, loading, updateBlocked } = useP4Pick(["offline", "disconnected", "busy", "loading", "updateBlocked"]);
  const { loading: starting, prefs, prefsReady, openPanel } = useWorkspacePick(["loading", "prefs", "prefsReady", "openPanel"]);
  const active = useActivities().length > 0;
  const drafts = useHistoryCache()!.drafts;
  const blocked = useSyncExternalStore(drafts.subscribe, () => updateBlocked(connection => !!drafts.get(connection)));
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine);
  const unavailable = starting || loading || offline || disconnected || !online;
  const canRestart = () => !unavailable && !busy && !active && !updateBlocked(connection => !!drafts.get(connection));
  useEffect(() => {
    if (isTauri()) void updaterApi.enabled().then(setEnabled).catch(() => setEnabled(false));
  }, []);
  const allowInstall = useRef<() => boolean>(() => false);
  useLayoutEffect(() => {
    allowInstall.current = () => prefs.automaticUpdates && !interacted.current && !openPanel &&
      !document.querySelector('[role="dialog"]') && canRestart();
    return () => { allowInstall.current = () => false; };
  });
  useEffect(() => {
    const interrupt = () => { interacted.current = true; };
    const events = ["keydown", "pointerdown", "wheel"];
    for (const event of events) window.addEventListener(event, interrupt, true);
    return () => {
      for (const event of events) window.removeEventListener(event, interrupt, true);
    };
  }, []);
  useEffect(() => {
    if (!enabled || unavailable || !prefsReady) return;
    if (!prefs.automaticUpdates) {
      try { if (localStorage.getItem("p4rrot.startupUpdates") === "false") return; } catch { return; }
    }
    const timer = window.setTimeout(() => {
      void appUpdates.start(prefs.automaticUpdates ? () => allowInstall.current() : undefined);
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [prefs.automaticUpdates, prefsReady, enabled, unavailable]);

  return <Updates.Provider value={{ enabled, offline: unavailable, blocked: blocked || busy || active, canRestart }}>
    {children}
    {enabled && <AppUpdateBanner />}
  </Updates.Provider>;
}

export function AppUpdateBanner() {
  useTranslation();
  const state = useAppUpdates();
  const { setOpenPanel } = useWorkspacePick(["setOpenPanel"]);
  useEffect(() => {
    const notice = state.notice;
    if (!notice) return;
    if (notice.kind === "installed") {
      toast.success(t("desktop.appUpdates.update_installed"), {
        id: "app-update", duration: Infinity, description: t("desktop.appUpdates.restart_when_your_work_is_saved"),
        action: { label: t("desktop.appUpdates.details"), onClick: () => setOpenPanel("settings") },
        cancel: { label: t("desktop.appUpdates.later"), onClick: () => {} },
      });
    } else if (notice.kind === "error") {
      toast.error(t("desktop.appUpdates.update_could_not_be_completed"), {
        id: "app-update", description: notice.message, duration: 10_000,
        action: { label: t("desktop.appUpdates.details"), onClick: () => setOpenPanel("settings") },
      });
    }
    appUpdates.dismissNotice(notice.id);
  }, [state.notice, setOpenPanel]);
  useEffect(() => {
    if (state.request === "install" || state.status === "downloading" || state.status === "installing") {
      toast.dismiss("app-update");
      toast.loading(statusLabel(state), { id: "app-update-progress", duration: Infinity });
    } else {
      toast.dismiss("app-update-progress");
      if (state.request === "check" || state.status === "checking") toast.dismiss("app-update");
    }
  }, [state]);
  return null;
}

function UpdateActions({ unsaved = false }: { unsaved?: boolean }) {
  const controls = useContext(Updates);
  const state = useAppUpdates();
  if (!controls?.enabled) return null;
  return <UpdatesSettingsView state={state} offline={controls.offline} blocked={controls.blocked || unsaved}
    onCheck={() => void appUpdates.check()} onInstall={target => {
      if (state.status !== "ready") void appUpdates.download(target);
      else if (!unsaved && controls.canRestart()) void appUpdates.install(target);
    }} onRestart={() => { if (!unsaved && controls.canRestart()) void appUpdates.restart(); }} />;
}

export function UpdatesSettings({ automatic, onAutomaticChange, unsaved }: {
  automatic?: boolean;
  onAutomaticChange?: (enabled: boolean) => void;
  unsaved?: boolean;
}) {
  const controls = useContext(Updates);
  useTranslation();
  if (!controls) return null;
  return <section className="grid gap-3">
    {controls.enabled ? <UpdateActions unsaved={unsaved} /> :
      <h3 className="text-sm font-medium">{t("desktop.appUpdates.application_updates")}</h3>}
    {onAutomaticChange && <label className="flex items-center gap-2 text-sm">
      <Checkbox disabled={!controls.enabled} checked={automatic} onCheckedChange={value => onAutomaticChange(value === true)} />
      {t("desktop.appUpdates.automatic")}
    </label>}
    <p className="text-xs text-muted-foreground">{t(controls.enabled ? "desktop.appUpdates.autoHint" : "desktop.appUpdates.localBuild")}</p>
  </section>;
}

const lastSeenKey = "p4rrot.releaseNotesSeen.";

function hasRead(release: string) {
  try { return localStorage.getItem(lastSeenKey + release) === "true"; } catch { return false; }
}

export function WhatsNewButton() {
  useTranslation();
  const [open, setOpen] = useState(false);
  const { update } = useAppUpdates();
  const latest = update?.version ?? version;
  const [seen, setSeen] = useState<string | null>(null);
  const unread = !open && ((seen !== latest && !hasRead(latest)) || (!seen && !hasRead(version)));
  const label = t("desktop.appUpdates.whatsNew");
  useEffect(() => {
    if (!open) return;
    try {
      localStorage.setItem(lastSeenKey + version, "true");
      localStorage.setItem(lastSeenKey + latest, "true");
    } catch { /* Remember for this session only. */ }
  }, [open, latest]);
  return <Popover.Root open={open} onOpenChange={next => {
    setSeen(latest);
    setOpen(next);
  }}>
    <HoverTip side="right" label={label}>
      <Popover.Trigger asChild>
        <Button variant="ghost" size="icon" className="relative" aria-label={label}
          aria-description={unread ? t("desktop.appUpdates.unread") : undefined}>
          <MegaphoneIcon />
          {unread && <span aria-hidden className="absolute top-1 right-1 size-2 rounded-full bg-primary ring-2 ring-sidebar">
            <span className="block size-full rounded-full bg-primary motion-safe:animate-[ping_1s_ease-out_2]" />
          </span>}
        </Button>
      </Popover.Trigger>
    </HoverTip>
    <Popover.Portal>
      <Popover.Content side="right" align="end" sideOffset={12} collisionPadding={12} aria-label={label}
        className="z-50 grid max-h-[min(75vh,var(--radix-popover-content-available-height))] w-[min(24rem,80vw)] gap-4 overflow-y-auto rounded-xl border bg-popover p-4 text-popover-foreground shadow-lg">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-semibold">{label}</h2>
          <span className="text-xs text-muted-foreground">{versionLabel(version)}</span>
          <Popover.Close asChild>
            <Button variant="ghost" size="icon-xs" className="ml-auto" aria-label={t("common.close")}><XIcon /></Button>
          </Popover.Close>
        </div>
        <div className="min-w-0"><ReleaseNotesContent notes={import.meta.env.VITE_P4RROT_RELEASE_NOTES?.trim() || t("desktop.appUpdates.localNotes")} /></div>
        <UpdateActions />
      </Popover.Content>
    </Popover.Portal>
  </Popover.Root>;
}

export function UpdatesSettingsView({ state, onCheck, onInstall, onRestart, blocked = false, offline = false }: {
  blocked?: boolean;
  offline?: boolean;
  state: UpdateSnapshot;
  onCheck: () => void;
  onInstall: (version: string) => void;
  onRestart: () => void;
}) {
  useTranslation();
  const busy = updateBusy(state);
  const update = state.update;
  const ready = state.status === "ready";
  const canInstall = update && (ready || ["available", "error"].includes(state.status));
  const percent = state.totalBytes && state.totalBytes > 0
    ? Math.min(100, Math.max(0, 100 * state.downloadedBytes / state.totalBytes))
    : null;
  const checking = state.request === "check" || state.status === "checking";
  const checkFailed = state.status === "error" && (state.lastRequest === "check" || !state.update);
  const checkSucceeded = !checking && state.lastRequest === "check" && !state.error && ["current", "available"].includes(state.status);
  const checkFeedback = checking ? t("desktop.appUpdates.checking_for_updates")
    : checkFailed ? state.error || t("desktop.appUpdates.the_update_could_not_be_completed")
    : checkSucceeded ? statusLabel(state) : null;
  const hasUpdateWorkflow = ["downloading", "installing", "installed"].includes(state.status) || state.request === "install" || state.request === "restart";
  const workflowLabel = state.request === "install" && state.status === "available"
    ? t("desktop.appUpdates.preparing_update") : statusLabel(state);
  const installFailed = state.status === "error" && (state.lastRequest === "install" || state.lastRequest === "download");
  const restartFailed = state.status === "installed" && !!state.error && state.lastRequest === "restart";
  return (
    <section aria-labelledby="updates-title" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="updates-title" className="text-sm font-medium">{t("desktop.appUpdates.application_updates")}</h3>
        <HoverTip label={checkFeedback ?? t("desktop.appUpdates.check_for_a_new_version")}>
          <span className="inline-flex">
            <Button
              variant="outline"
              size="sm"
              disabled={offline || busy || ready || state.status === "installed"}
              aria-busy={checking}
              aria-label={checkFeedback ? `${t("desktop.appUpdates.check_for_updates")}: ${checkFeedback}` : undefined}
              onClick={onCheck}
            >
              <span className="inline-flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
                {checking ? <RefreshCwIcon className="motion-safe:animate-spin" /> : checkFailed ? <XIcon className="text-destructive" /> : checkSucceeded ? <CheckIcon /> : <RefreshCwIcon />}
              </span>
              {t("desktop.appUpdates.check_for_updates")}
            </Button>
          </span>
        </HoverTip>
      </div>
      {offline || ((ready || state.status === "installed") && blocked) ? <p role="status" className="text-xs text-muted-foreground">{t(offline ? "desktop.appUpdates.offline" : "desktop.appUpdates.blocked")}</p> : null}
      {checkFailed ? (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <HoverTip label={state.error ?? undefined}>
            <span className="text-destructive">{t("desktop.appUpdates.check_failed")}</span>
          </HoverTip>
          <Button size="xs" variant="ghost" onClick={() => openReleaseNoteLink("https://github.com/MrFok/p4rrot/releases/latest")}>
            {t("desktop.appUpdates.manual_download")}<ExternalLinkIcon />
          </Button>
        </div>
      ) : null}
      <span role="status" className="sr-only">{checkFeedback}</span>
      {hasUpdateWorkflow ? (
        <div role="status" className="grid gap-2 text-sm text-muted-foreground">
          <p>{workflowLabel}</p>
          {state.status === "downloading" ? (
            <div
              role="progressbar"
              aria-label={t("desktop.appUpdates.update_download")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent ?? undefined}
              className="h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div
                className={`h-full rounded-full bg-primary ${percent === null ? "motion-safe:animate-pulse" : ""}`}
                style={{ width: `${percent ?? 100}%` }}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      {update ? (
        <div className="grid min-w-0 gap-3 rounded-lg border bg-muted/20 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="grid gap-1">
              <p className="text-xs text-muted-foreground">{t("desktop.appUpdates.latest_version")}</p>
              <h4 className="text-lg leading-6 font-medium tracking-tight">{versionLabel(update.version)}</h4>
            </div>
            {canInstall ? (
              <HoverTip label={installFailed ? state.error : undefined}>
                <Button size="sm" disabled={busy || offline || (ready && blocked)} onClick={() => onInstall(update.version)}>
                  {installFailed ? <XIcon /> : <ArrowDownToLineIcon />}{t(ready ? "desktop.appUpdates.update" : "desktop.appUpdates.download")}
                </Button>
              </HoverTip>
            ) : null}
          </div>
          {update.notes?.trim() ? (
            <ScrollArea className="min-w-0 border-t pt-1" gutter={false} viewportClassName="max-h-[min(40vh,24rem)] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50" viewportProps={{ role: "region", "aria-label": t("desktop.appUpdates.release_notes"), tabIndex: 0 }} scrollbars="vertical">
              <ReleaseNotesContent notes={update.notes} />
            </ScrollArea>
          ) : null}
        </div>
      ) : null}
      {state.status === "installed" ? (
        <div>
          <HoverTip label={restartFailed ? state.error : undefined}>
            <Button size="sm" disabled={busy || offline || blocked} onClick={onRestart}>
              <span className="inline-flex size-4 shrink-0 items-center justify-center" aria-hidden="true">
                {state.request === "restart" ? <RotateCwIcon className="motion-safe:animate-spin" /> : restartFailed ? <XIcon /> : <RotateCwIcon />}
              </span>
              {t("desktop.appUpdates.restart_rebaseraven")}
            </Button>
          </HoverTip>
        </div>
      ) : null}
      <span role="status" className="sr-only">{installFailed || restartFailed ? state.error : null}</span>
    </section>
  );
}


function ReleaseNotesContent({ notes }: { notes: string }) {
  const [Renderer, setRenderer] = useState<NotesRenderer | null>(() => cachedNotesRenderer);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (Renderer) return;
    let current = true;
    void import("@/components/release-notes").then((module) => {
      cachedNotesRenderer = module.default;
      if (current) setRenderer(() => module.default);
    }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [Renderer, attempt]);

  if (Renderer) return <Renderer notes={notes} label={t("desktop.appUpdates.release_notes")} onOpenLink={openReleaseNoteLink} />;
  if (!failed) return <p role="status" className="p-3">{t("common.loading")}</p>;
  return <div className="p-3">
    <div role="alert" className="mb-3 flex items-start gap-3">
      <p className="min-w-0 flex-1 leading-relaxed">{t("desktop.appUpdates.could_not_load_release_notes")}</p>
      <Button size="xs" variant="outline" onClick={() => { setFailed(false); setAttempt((value) => value + 1); }}>{t("common.retry")}</Button>
    </div>
    <p className="whitespace-pre-wrap break-words text-foreground">{notes}</p>
  </div>;
}
