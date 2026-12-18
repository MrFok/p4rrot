import { useShortcutBindings } from "@/state/use-shortcut-bindings";
import { useDiffCommand } from "@/components/p4/use-diff-shortcut";
import { requestWorkspaceAction, showTree } from "@/lib/p4-navigation";
import { useWorkspaceActions } from "@/state/use-workspace-actions";
import { useWorkspacePick } from "@/state/workspace-context";
import { usePerforceNavigation } from "@/state/use-perforce-navigation";
import { useTranslation } from "@/i18n";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { SearchIcon } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Kbd } from "@/components/ui/kbd";
import { normalizeRepoPath } from "@/lib/format";
import { fuzzyScore } from "@/lib/fuzzy";
import { formatCombo, isComposingKey, isEditableTarget, matchesCombo, shortcutCombos, type KeyCombo, type ShortcutId } from "@/lib/shortcuts";
import { cn } from "@/lib/utils";
import { useP4 } from "@/state/p4-context";
import { useSyncSelection } from "@/state/p4-sync-selection";

interface Command {
  id: string;
  label: string;
  group: string;
  detail?: string;
  shortcut?: ShortcutId;
  combos?: KeyCombo[];
  dynamic?: boolean;
  requiresPane?: boolean;
  run: () => void;
}

function available(command: Command) {
  return !command.requiresPane || !document.querySelector("[data-pinned-diff]");
}

function ownsKeyboard(target: EventTarget | null) {
  return isEditableTarget(target) || (target instanceof Element && !!target.closest("[data-change-editor]"));
}

const QUIET_LIMIT = 6;

/** Owns the app-wide shortcuts and the command palette that lists them. */
export function CommandCenter() {
  const { t } = useTranslation();
  const { openWorkspace, openFolder } = usePerforceNavigation();
  const workspace = useWorkspaceActions();
  const { prefs, recents, openPanel, setOpenPanel, setDiffOptions } = useWorkspacePick(["prefs","recents","openPanel","setOpenPanel","setDiffOptions"]);
  const { activeTabId, tabs } = workspace;
  const p4 = useP4();
  const syncTargets = useSyncSelection(p4.connection);
  const activeTab = tabs.find((tab) => tab.id === activeTabId);
  const perforceOpen = activeTab?.kind === "repo" && activeTab.vcs === "perforce";

  const bindings = useShortcutBindings();
  const runDiff = useDiffCommand();
  const commands = useMemo(() => {
    const list: Command[] = [];
    const cycle = (step: number) => {
      if (tabs.length === 0) return;
      const index = tabs.findIndex((tab) => tab.id === activeTabId);
      const start = index < 0 ? (step > 0 ? -1 : 0) : index;
      const next = tabs[(start + step + tabs.length) % tabs.length];
      if (next) workspace.setActiveTab(next.id);
    };
    if (perforceOpen && p4.offline) {
      if (!p4.busy) list.push({ id: "go-online", label: t("p4.goOnline"), group: t("p4.workspace"), run: p4.reconnectAndReview });
      list.push(
        { id: "offline-edit", label: t("p4.checkOut"), group: t("p4.workspace"), shortcut: "checkout", run: () => requestWorkspaceAction("checkout") },
        { id: "offline-pending", label: t("p4.pending"), group: t("p4.workspace"), shortcut: "viewChanges", run: () => p4.setView("pending") },
        { id: "offline-history", label: t("p4.submitted"), group: t("p4.workspace"), shortcut: "viewHistory", run: () => p4.setView("submitted") },
        { id: "offline-files", label: t("p4.workspace"), group: t("p4.workspace"), shortcut: "workspaceTree", run: () => p4.setView("workspace") },
      );
    }
    if (perforceOpen && !p4.offline) {
      list.push(
        ...(p4.connection ? [{ id: "jump-change", requiresPane: true, label: t("p4.jumpChange"), group: t("desktop.commandPalette.navigate"), run: () => requestWorkspaceAction("jump") }] : []),
        { id: "depot-tree", requiresPane: true, label: t("p4.depot"), group: t("desktop.commandPalette.navigate"), shortcut: "depotTree", run: () => showTree("depot") },
        { id: "workspace-tree", requiresPane: true, label: t("p4.workspace"), group: t("desktop.commandPalette.navigate"), shortcut: "workspaceTree", run: () => showTree("workspace") },
        { id: "workspaces", label: t("p4.editWorkspace"), group: t("desktop.commandPalette.navigate"), shortcut: "workspaces", run: () => p4.setWorkspaceOpen(true) },
        { id: "view-pending", label: t("desktop.commandPalette.go_to_pending"), group: t("desktop.commandPalette.navigate"), shortcut: "viewChanges", run: () => p4.setView("pending") },
        { id: "view-submitted", label: t("desktop.commandPalette.go_to_history"), group: t("desktop.commandPalette.navigate"), shortcut: "viewHistory", run: () => p4.setView("submitted") },
        { id: "view-workspace", label: t("desktop.commandPalette.go_to_workspace"), group: t("desktop.commandPalette.navigate"), shortcut: "viewFiles", run: () => p4.setView("workspace") },
        ...(p4.view === "workspace" ? [{ id: "check-out", requiresPane: true, label: t("p4.checkOut"), group: t("p4.workspace"), shortcut: "checkout" as const, run: () => requestWorkspaceAction("checkout") }] : []),
        ...(p4.view === "workspace" || p4.view === "pending" ? [{ id: "diff", requiresPane: true, label: t("shortcutSettings.diff"), group: t("p4.workspace"), shortcut: "diff" as const, run: runDiff }] : []),
        ...(p4.view === "pending" ? [{ id: "submit-dialog", requiresPane: true, label: t("p4.submitChangelist"), group: t("p4.pending"), shortcut: "submitDialog" as const, run: () => requestWorkspaceAction("submit") }] : []),
        ...(syncTargets && !p4.busy && !p4.disconnected ? [{
          id: "sync", requiresPane: true, label: t("desktop.commandPalette.get_latest"),
          group: t("desktop.appSidebar.workspace"), shortcut: "fetch" as const, run: () => void p4.sync(syncTargets),
        }] : []),
        { id: "integrate-paths", label:t("p4.integration.title"), group:t("desktop.appSidebar.workspace"), run:() => p4.openIntegration() },
        { id: "team-shelves", label: t("p4.shelves.title"), group: t("desktop.appSidebar.workspace"), shortcut: "viewStash", run: () => p4.setView("shelves") },
        ...(p4.connection?.stream ? [{ id: "switch-stream", label:t("p4.switchStream.title"), group:t("desktop.appSidebar.workspace"), run:() => p4.setWorkspaceOpen(true) }, { id: "stream-integration", shortcut: "streams" as const, label: t("p4.streams.title"), group: t("desktop.appSidebar.workspace"), run: () => p4.setStreamOpen(true) }] : []),
        { id: "reconcile", label: t("desktop.commandPalette.reconcile_offline_work"), group: t("desktop.appSidebar.workspace"), run: () => void p4.reconcile() },
        { id: "clean-workspace", label: t("p4.clean.title"), group: t("desktop.appSidebar.workspace"), run: () => p4.openClean() },
        { id: "refresh-p4", shortcut: "refreshWorkspace", label: t("desktop.commandPalette.refresh_workspace"), group: t("desktop.appSidebar.workspace"), run: () => void p4.refresh() },
        { id: "editor", label: t("desktop.appHeader.open_in_editor"), group: t("desktop.commandPalette.repository"), shortcut: "openInEditor", run: () => void workspace.openInEditor() },
        { id: "terminal", label: t("desktop.appHeader.open_terminal"), group: t("desktop.commandPalette.repository"), shortcut: "openTerminal", run: () => void workspace.openTerminal() },
        { id: "reveal", label: t("desktop.sshKeysSettings.open_folder"), group: t("desktop.commandPalette.repository"), run: () => void workspace.revealRepo() },
        { id: "close", label: t("desktop.commandPalette.close_repository"), group: t("desktop.commandPalette.repository"), shortcut: "closeRepository", run: () => workspace.closeRepo() },
        {
          id: "toggle-split",
          requiresPane: true,
          label: prefs.diffSplit ? t("desktop.commandPalette.show_diffs_inline") : t("desktop.commandPalette.show_diffs_side_by_side"),
          group: t("desktop.commandPalette.view"),
          run: () => void setDiffOptions({ split: !prefs.diffSplit }),
        },
      );
    }
    list.push(
      { id: "open", label: t("desktop.commandPalette.open_local_repository"), group: t("desktop.commandPalette.repository"), shortcut: "openRepository", run: () => void openFolder() },
      { id: "next-tab", label: t("desktop.commandPalette.next_tab"), group: t("desktop.commandPalette.navigate"), shortcut: "nextTab", run: () => cycle(1) },
      { id: "previous-tab", label: t("desktop.commandPalette.previous_tab"), group: t("desktop.commandPalette.navigate"), shortcut: "previousTab", run: () => cycle(-1) },
      { id: "settings", label: t("common.settings"), group: t("desktop.commandPalette.app"), shortcut: "settings", run: () => setOpenPanel("settings") },
    );
    const open = new Set(tabs.flatMap((tab) => (tab.kind === "repo" ? [normalizeRepoPath(tab.path)] : [])));
    for (const recent of recents) {
      if (open.has(normalizeRepoPath(recent.path))) continue;
      list.push({
        id: `repo:${recent.path}`,
        label: t("desktop.commandPalette.openRepository", { name: recent.name }),
        detail: recent.path,
        group: t("desktop.appMenu.recent_repositories"),
        dynamic: true,
        run: () => openWorkspace(recent.path),
      });
    }
    for (const command of list) {
      if (!command.shortcut) continue;
      command.combos = shortcutCombos(bindings, command.shortcut);
    }
    return list;
  }, [bindings, t, activeTabId, openWorkspace, openFolder, workspace, p4, perforceOpen, prefs, recents, runDiff, setDiffOptions, setOpenPanel, syncTargets, tabs]);

  useLayoutEffect(() => {
    const palette = shortcutCombos(bindings, "palette");
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || isComposingKey(event)) return;
      if (document.querySelector('[role="menu"], [role="alertdialog"]')) return;
      const paletteOpen = openPanel === "palette";
      if (!paletteOpen && (openPanel || document.querySelector('[role="dialog"], dialog[open]')
        || ownsKeyboard(event.target) || ownsKeyboard(document.activeElement))) return;
      if (palette.some((combo) => matchesCombo(event, combo))) {
        event.preventDefault();
        if (!event.repeat) setOpenPanel(paletteOpen ? null : "palette");
        return;
      }
      if (paletteOpen) return;
      for (const command of commands) {
        if (!command.combos?.some((combo) => matchesCombo(event, combo)) || !available(command)) continue;
        event.preventDefault();
        if (!event.repeat) command.run();
        return;
      }
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [bindings, commands, openPanel, setOpenPanel]);

  return (
    <Dialog open={openPanel === "palette"} onOpenChange={(open) => setOpenPanel(open ? "palette" : null)}>
      <DialogContent
        showCloseButton={false}
        className="top-[14%] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl"
      >
        <DialogTitle className="sr-only">{t("desktop.commandPalette.command_palette")}</DialogTitle>
        {openPanel === "palette" ? (
          <PaletteBody
            commands={commands.filter(available)}
            onRun={(command) => {
              setOpenPanel(null);
              command.run();
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PaletteBody({ commands, onRun }: { commands: Command[]; onRun: (command: Command) => void }) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const activeRef = useRef<HTMLButtonElement>(null);

  const results = useMemo(() => {
    if (!query.trim()) {
      const quiet = new Map<string, number>();
      return commands.filter((command) => {
        if (!command.dynamic) return true;
        const shown = quiet.get(command.group) ?? 0;
        if (command.group === t("desktop.appHeader.remote_branches") || shown >= QUIET_LIMIT) return false;
        quiet.set(command.group, shown + 1);
        return true;
      });
    }
    return commands
      .map((command) => ({ command, score: fuzzyScore(query, `${command.label} ${command.detail ?? ""}`) }))
      .filter((item): item is { command: Command; score: number } => item.score !== null)
      .sort((left, right) => right.score - left.score)
      .slice(0, 60)
      .map((item) => item.command);
  }, [t, commands, query]);
  const shown = Math.min(active, Math.max(0, results.length - 1));

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [shown]);

  return (
    <div className="flex max-h-[min(28rem,70vh)] flex-col">
      <div className="flex items-center gap-2 border-b px-3">
        <SearchIcon className="size-4 shrink-0 text-muted-foreground" />
        <input
          autoFocus
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          value={query}
          placeholder={t("desktop.commandPalette.type_a_command_branch_or_repository")}
          aria-label={t("desktop.commandPalette.command")}
          className="h-11 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (isComposingKey(event.nativeEvent)) return;
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              const step = event.key === "ArrowDown" ? 1 : -1;
              setActive((current) => (current + step + results.length) % Math.max(1, results.length));
            } else if (event.key === "Enter") {
              event.preventDefault();
              const command = results[shown];
              if (command) onRun(command);
            }
          }}
        />
      </div>
      <div role="listbox" aria-label={t("desktop.welcomeScreen.commands")} className="min-h-0 flex-1 overflow-y-auto p-1">
        {results.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">{t("desktop.commandPalette.no_matching_commands")}</p>
        ) : null}
        {results.map((command, index) => (
          <button
            key={command.id}
            ref={index === shown ? activeRef : undefined}
            type="button"
            role="option"
            aria-selected={index === shown}
            className={cn(
              "flex w-full items-center gap-3 rounded-md px-2.5 py-1.5 text-left text-sm",
              index === shown ? "bg-muted" : "hover:bg-muted/60",
            )}
            onMouseMove={() => setActive(index)}
            onClick={() => onRun(command)}
          >
            <span className="min-w-0 flex-1 truncate">
              {command.label}
              {command.detail ? (
                <span className="ml-2 font-mono text-[11px] text-muted-foreground">{command.detail}</span>
              ) : null}
            </span>
            <span className="shrink-0 text-[11px] text-muted-foreground">{command.group}</span>
            {command.combos?.length ? <Kbd>{formatCombo(command.combos[0])}</Kbd> : null}
          </button>
        ))}
      </div>
    </div>
  );
}
