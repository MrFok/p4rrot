import { DiffDefaultsSettings } from "@/components/diff-defaults-settings";
import { DiagnosticsSettings } from "./diagnostics-settings";
import { readShortcutSettings, ReservedShortcut, saveShortcuts, setShortcut, ShortcutConflict, shortcutFileLimit, watchShortcuts } from "@/lib/p4-shortcuts";
import { formatCombo, isComposingKey, recordedCombo, shortcutCombos, shortcutIds, type ShortcutId } from "@/lib/shortcuts";
import { useWorkspacePick } from "@/state/workspace-context";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ExecutablePicker, useExecutableSetting } from "./executable-picker";
import {
  CheckIcon,
  ChevronDownIcon,
  CircleAlertIcon,
  InfoIcon,
  KeyboardIcon,
  ListIcon,
  RotateCcwIcon,
  SlidersHorizontalIcon,
} from "lucide-react";
import { useTheme } from "next-themes";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { HoverTip } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/checkbox";
import { Kbd } from "@/components/ui/kbd";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Label } from "@/components/ui/label";
import { AvatarSettings } from "@/components/avatar-settings";
import { PerforceMark } from "@/components/vcs-icon";
import { errorMessage, gitApi } from "@/lib/git";
import { p4Api } from "@/lib/p4";
import { loadSettingsData } from "@/lib/settings-data";
import { createSettingsWriter } from "@/lib/settings-writes";
import { codeFontStyle } from "@/lib/code-font";
import { AUTO_FETCH_CHOICES, defaultPrefs, normalizeCodeFontFamily, normalizePrefs } from "@/lib/prefs";
import { cn } from "@/lib/utils";
import type { AppPrefs, TerminalOption } from "@/types/git";
import { t, type LanguagePreference , useTranslation} from "@/i18n";

type SettingsSection = "perforce" | "general" | "shortcuts";
type GuiTool = { id: string; name: string; installed: boolean };
type ThemeChoice = "dark" | "light" | "system";

const themeOptions: { id: ThemeChoice; label: string }[] = [
  { id: "dark", get label() { return t("desktop.settingsDialog.dark"); } },
  { id: "light", get label() { return t("desktop.settingsDialog.light"); } },
  { id: "system", get label() { return t("desktop.settingsDialog.system"); } },
];

export function SettingsDialog({
  open,
  initialSection = "general",
  onOpenChange,
}: {
  open: boolean;
  initialSection?: SettingsSection;
  onOpenChange: (open: boolean) => void;
}) {

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent aria-describedby={undefined} className="flex h-[min(40rem,calc(100vh-4rem))] w-[min(56rem,calc(100vw-4rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none">
        {/* Mounted on each open, so the fields load fresh every time. */}
        <SettingsForm open={open} initialSection={initialSection} />
      </DialogContent>
    </Dialog>
  );
}

function SettingsForm({ open, initialSection }: { open: boolean; initialSection: SettingsSection }) {
  useTranslation();
  const { theme, setTheme } = useTheme();
  const { prefs, updatePrefs } = useWorkspacePick(["prefs", "updatePrefs"]);
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [route, setRoute] = useState({ open, initialSection });
  if (route.open !== open || route.initialSection !== initialSection) {
    setRoute({ open, initialSection });
    if (open) setSection(initialSection);
  }
  const [reload, setReload] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [incomplete, setIncomplete] = useState(false);
  const [terminalId, setTerminalId] = useState(prefs.terminalId);
  const [terminals, setTerminals] = useState<TerminalOption[]>([]);
  const [editorId, setEditorId] = useState(prefs.editorId);
  const [editors, setEditors] = useState<TerminalOption[]>([]);
  const [guiTools, setGuiTools] = useState<GuiTool[]>([]);
  const [guiToolsReady, setGuiToolsReady] = useState(false);
  const p4Executable = useExecutableSetting("p4", prefs.p4Path, prefs.extraP4Paths, p4Api.checkExecutable,
    (p4Path, extraP4Paths) => persistPrefs(extraP4Paths ? { p4Path, extraP4Paths } : { p4Path }));
  const { load: loadP4Executable } = p4Executable;
  const [p4Refresh, setP4Refresh] = useState(String(prefs.p4RefreshMinutes));
  const [themeChoice, setThemeChoice] = useState<ThemeChoice>(() =>
    theme === "light" || theme === "dark" || theme === "system" ? theme : "dark",
  );
  const prefsWriter = useRef(createSettingsWriter(prefs));

  useEffect(() => {
    let live = true;
    const revision = prefsWriter.current.revision;
    void loadSettingsData()
      .then((data) => {
        if (!live) return;
        const options = data.terminals ?? [];
        const editorOptions = data.editors ?? [];
        const prefs = normalizePrefs(data.prefs ?? prefsWriter.current.value);
        const applyPrefs = data.prefs !== null && revision === prefsWriter.current.revision;
        if (applyPrefs) setTerminalId(prefs.terminalId);
        setTerminals(options);
        if (applyPrefs) setEditorId(prefs.editorId);
        setEditors(editorOptions);
        setGuiTools(data.guiTools ?? []);
        setGuiToolsReady(true);
        if (applyPrefs) setP4Refresh(String(prefs.p4RefreshMinutes));
        loadP4Executable(data.p4Executables?.pathP4 ?? null, applyPrefs, prefs.p4Path, prefs.extraP4Paths);
        setIncomplete(data.incomplete);
        setLoaded(true);
      })
      .catch((error) => toast.error(errorMessage(error)));
    return () => { live = false; };
  }, [reload, loadP4Executable]);

  async function persistPrefs(patch: Partial<AppPrefs>) {
    try {
      await prefsWriter.current.save(patch, updatePrefs);
      if ("p4Path" in patch) setReload((value) => value + 1);
      return true;
    } catch (error) {
      toast.error(errorMessage(error));
      return false;
    }
  }

  return (
    <>
      <div className="flex min-h-0 flex-1">
        <aside className="flex w-44 shrink-0 flex-col gap-1 border-r p-4">
          <NavButton active={section === "general"} icon={<SlidersHorizontalIcon />} onClick={() => setSection("general")}>
            {t("desktop.settingsDialog.general")}</NavButton>
          <NavButton active={section === "perforce"} icon={<PerforceMark />} onClick={() => setSection("perforce")}>
            Perforce
          </NavButton>
          <NavButton active={section === "shortcuts"} icon={<KeyboardIcon />} onClick={() => setSection("shortcuts")}>
            {t("shortcutSettings.nav")}
          </NavButton>
        </aside>
        <ScrollArea key={section} className="min-w-0 flex-1" scrollbars="vertical">
        <div className="p-6">
          {incomplete ? (
            <div role="alert" className="mb-4 flex items-center gap-3 rounded-lg border border-destructive/30 px-3 py-2 text-sm">
              <p className="min-w-0 flex-1">{t("desktop.settingsDialog.some_settings_could_not_be_loaded")}</p>
              <Button variant="outline" size="sm" onClick={() => setReload((value) => value + 1)}>{t("common.retry")}</Button>
            </div>
          ) : null}
          {section === "shortcuts" ? (
            <>
              <DialogHeader>
                <DialogTitle>{t("shortcutSettings.title")}</DialogTitle>
              </DialogHeader>
              <div className="mt-6">
                <ShortcutSettings />
              </div>
            </>
          ) : section === "perforce" ? (
            <>
              <DialogHeader>
                <DialogTitle>Perforce</DialogTitle>
              </DialogHeader>
              <div className="mt-6 grid gap-8">
                <FieldGroup title={t("desktop.settingsDialog.executable")}>
                  <ExecutablePicker setting={p4Executable} />
                </FieldGroup>
                <AvatarSettings ready={loaded} vcs="perforce" provider={prefs.p4AvatarProvider} onSave={async p4AvatarProvider => {
                  if (!await persistPrefs({p4AvatarProvider})) throw new Error("Could not save the avatar provider.");
                }} />
                <FieldGroup title={t("p4.fileTree")}>
                  <SelectField<AppPrefs["p4TreeOrder"]>
                    id="p4-tree-order"
                    ready={loaded}
                    label={t("p4.treeOrder")}
                    value={prefs.p4TreeOrder}
                    options={[
                      { id: "depotFirst", label: t("p4.depotFirst") },
                      { id: "workspaceFirst", label: t("p4.workspaceFirst") },
                    ]}
                    onChange={(p4TreeOrder) => { void persistPrefs({ p4TreeOrder }); }}
                  />
                </FieldGroup>
                {loaded && <SyncSettings prefs={prefs} save={persistPrefs} />}
                <FieldGroup title={t("p4.manual.externalSetting")} hint={t("p4.manual.externalHint")}>
                  <ToolPicker emptyLabel={t("p4.manual.externalDefault")} id="p4-diff-tool" label={t("desktop.settingsDialog.diff_tool")} value={prefs.p4DiffTool} tools={guiTools} ready={guiToolsReady} onChange={(p4DiffTool) => { void persistPrefs({ p4DiffTool }); }} />
                  <ToolPicker emptyLabel={t("p4.manual.externalDefault")} id="p4-merge-tool" label={t("desktop.settingsDialog.merge_tool")} value={prefs.p4MergeTool} tools={guiTools} ready={guiToolsReady} onChange={(p4MergeTool) => { void persistPrefs({ p4MergeTool }); }} />
                </FieldGroup>
                <FieldGroup title={t("p4.keysTitle")} hint={t("p4.keysHint")}>
                  <ShortcutSettings onEdit={() => setSection("shortcuts")} />
                </FieldGroup>
                <FieldGroup title={t("common.refresh")}>
                  <SelectField
                    id="p4-refresh"
                    ready={loaded}
                    label={t("desktop.settingsDialog.refresh_in_the_background")}
                    value={p4Refresh}
                    options={AUTO_FETCH_CHOICES.map((minutes) => ({
                      id: String(minutes),
                      label: minutes === 0 ? t("desktop.settingsDialog.never") : t("common.everyMinutes", { count: minutes }),
                    }))}
                    onChange={(value) => {
                      setP4Refresh(value);
                      void persistPrefs({ p4RefreshMinutes: Number(value) });
                    }}
                  />
                </FieldGroup>
              </div>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>{t("desktop.settingsDialog.general")}</DialogTitle>
              </DialogHeader>
              <div className="mt-6 grid gap-8">
                <FieldGroup title={t("language.label")} hint={t("language.hint")}>
                  <SelectField<LanguagePreference>
                    id="language-choice"
                    ready={loaded}
                    label={t("language.label")}
                    value={prefs.language}
                    options={[
                      { id: "system", label: t("language.system") },
                      { id: "en", label: t("language.english") },
                      { id: "zh-CN", label: t("language.chinese") },
                    ]}
                    onChange={(language) => { void persistPrefs({ language }); }}
                  />
                </FieldGroup>
                <FieldGroup title={t("desktop.settingsDialog.appearance")}>
                  <SelectField
                    id="theme-choice"
                    ready={loaded}
                    label={t("desktop.settingsDialog.theme")}
                    value={themeChoice}
                    options={themeOptions}
                    onChange={(value) => {
                      setThemeChoice(value);
                      setTheme(value);
                    }}
                  />
                </FieldGroup>
                <DiagnosticsSettings />
                {loaded && <CodeFontSettings prefs={prefs} save={persistPrefs} />}
                {loaded && <DiffDefaultsSettings prefs={prefs} save={persistPrefs} />}
                <FieldGroup title={t("desktop.settingsDialog.external_editor")}>
                  <AppPicker
                    id="editor-app"
                    ready={loaded}
                    options={editors.filter((editor) => editor.available)}
                    catalog={editors.filter((editor) => editor.id !== "system")}
                    value={editorId}
                    fallback={t("desktop.settingsDialog.system_default_app")}
                    onChange={(value) => {
                      setEditorId(value);
                      void persistPrefs({ editorId: value });
                    }}
                  />
                </FieldGroup>
                <FieldGroup title={t("desktop.settingsDialog.terminal")}>
                  <AppPicker
                    id="terminal-app"
                    ready={loaded}
                    options={terminals.filter((terminal) => terminal.available)}
                    catalog={terminals.filter((terminal) => terminal.id !== "auto")}
                    value={terminalId}
                    fallback={t("desktop.settingsDialog.system_default")}
                    onChange={(value) => {
                      setTerminalId(value);
                      void persistPrefs({ terminalId: value });
                    }}
                  />
                </FieldGroup>
              </div>
            </>
          )}
        </div>
        </ScrollArea>
      </div>
    </>
  );
}

function AppPicker({
  id,
  options,
  catalog,
  value,
  fallback,
  onChange,
  ready,
}: {
  id: string;
  options: TerminalOption[];
  catalog: TerminalOption[];
  value: string;
  fallback: string;
  onChange: (value: string) => void;
  ready: boolean;
}) {
  useTranslation();
  if (!ready) return <PickerSkeleton id={id} label={t("desktop.settingsDialog.application")} accessory />;
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{t("desktop.settingsDialog.application")}</Label>
      <div className="flex items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button id={id} type="button" variant="outline" className="min-w-0 flex-1 justify-between font-normal">
              <span className="truncate">{value === "system" ? t("desktop.settingsDialog.system_default_app") : value === "auto" ? t("desktop.settingsDialog.system_default") : options.find((item) => item.id === value)?.name ?? catalog.find((item) => item.id === value)?.name ?? (value || fallback)}</span>
              <ChevronDownIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
            {options.map((option) => (
              <DropdownMenuItem key={option.id} onClick={() => onChange(option.id)}>
                <span className="min-w-4">{option.id === value ? <CheckIcon className="size-3.5" /> : null}</span>
                <span className="truncate">{option.id === "system" ? t("desktop.settingsDialog.system_default_app") : option.id === "auto" ? t("desktop.settingsDialog.system_default") : option.name}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <SupportList items={catalog} />
      </div>
    </div>
  );
}

function SupportList({ items }: { items: { id: string; name: string; available: boolean }[] }) {
  useTranslation();
  const installed = items.filter((item) => item.available);
  const missing = items.filter((item) => !item.available);
  return (
    <DropdownMenu>
      <HoverTip label={t("desktop.settingsDialog.supported_tools")}>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="icon" className="shrink-0" aria-label={t("desktop.settingsDialog.supported_tools")}>
            <ListIcon />
          </Button>
        </DropdownMenuTrigger>
      </HoverTip>
      <DropdownMenuContent align="end" className="w-64">
        <SupportGroup title={t("desktop.settingsDialog.installed")} items={installed} />
        <DropdownMenuSeparator />
        <SupportGroup title={t("desktop.settingsDialog.not_installed")} items={missing} muted />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SupportGroup({
  title,
  items,
  muted = false,
}: {
  title: string;
  items: { id: string; name: string }[];
  muted?: boolean;
}) {
  useTranslation();
  return (
    <>
      <DropdownMenuLabel>{title}</DropdownMenuLabel>
      {items.length === 0 ? (
        <p className="px-1.5 py-1 text-xs text-muted-foreground">{t("desktop.settingsDialog.none")}</p>
      ) : (
        items.map((item) => (
          <div key={item.id} className={cn("truncate px-1.5 py-1 text-sm", muted && "text-muted-foreground")}>
            {item.name}
          </div>
        ))
      )}
    </>
  );
}

function SyncSettings({ prefs, save }: { prefs: AppPrefs; save: (patch: Partial<AppPrefs>) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [limit, setLimit] = useState(String(prefs.p4SyncFileLimit));
  return <FieldGroup title={t("p4.getLatest")}>
    <div className="flex items-center gap-3">
      <label className="flex flex-1 items-center gap-2 text-sm">
        <Checkbox checked={prefs.p4ConfirmLargeSync}
          onCheckedChange={checked => void save({ p4ConfirmLargeSync: checked === true })} />
        {t("p4.syncLimit.enable")}
      </label>
      <Input type="number" min={1} max={1_000_000_000} step={1} required className="w-32"
        aria-label={t("p4.syncLimit.files")} disabled={!prefs.p4ConfirmLargeSync}
        value={limit} onChange={event => setLimit(event.target.value)}
        onKeyDown={event => { if (event.key === "Enter") event.currentTarget.blur(); }}
        onBlur={async event => {
          const input = event.currentTarget;
          if (!input.validity.valid || !await save({ p4SyncFileLimit: input.valueAsNumber })) {
            setLimit(String(prefs.p4SyncFileLimit));
          }
        }} />
    </div>
    <HoverTip label={t("p4.autoResolveAfterSyncHint")}>
      <label className="flex items-center gap-2 text-sm">
        <Checkbox checked={prefs.p4AutoResolveAfterSync}
          onCheckedChange={checked => void save({ p4AutoResolveAfterSync: checked === true })} />
        {t("p4.autoResolveAfterSync")}
      </label>
    </HoverTip>
  </FieldGroup>;
}

const codeFonts = ["Cascadia Mono", "Consolas", "JetBrains Mono", "Fira Code"];

function CodeFontSettings({ prefs, save }: { prefs: AppPrefs; save: (patch: Partial<AppPrefs>) => Promise<boolean> }) {
  const { t } = useTranslation();
  const [family, setFamily] = useState(prefs.codeFontFamily);
  const [size, setSize] = useState(prefs.codeFontSize);
  const [custom, setCustom] = useState(Boolean(family) && !codeFonts.includes(family));
  const codeFontFamily = normalizeCodeFontFamily(family);
  return <FieldGroup title={t("desktop.settingsDialog.codeFont.title")}>
    <div className="grid grid-cols-[1fr_7rem] gap-3">
      <SelectField id="code-font-family" label={t("desktop.settingsDialog.codeFont.family")}
        value={custom ? "custom" : family || "default"}
        options={[
          { id: "default", label: t("desktop.settingsDialog.codeFont.default") },
          ...codeFonts.map(id => ({ id, label: id })),
          { id: "custom", label: t("desktop.settingsDialog.codeFont.custom") },
        ]}
        onChange={id => {
          setCustom(id === "custom");
          if (id === "custom") return;
          const value = id === "default" ? "" : id;
          setFamily(value);
          void save({ codeFontFamily: value });
        }} />
      <SelectField id="code-font-size" label={t("desktop.settingsDialog.codeFont.size")} value={String(size)}
        options={Array.from({ length: 8 }, (_, i) => ({ id: String(i + 11), label: t("desktop.settingsDialog.codeFont.pixels", { size: i + 11 }) }))}
        onChange={id => { setSize(Number(id)); void save({ codeFontSize: Number(id) }); }} />
    </div>
    {custom && <Input aria-label={t("desktop.settingsDialog.codeFont.name")} maxLength={100} value={family}
      onChange={event => setFamily(event.target.value)}
      onBlur={() => { setFamily(codeFontFamily); void save({ codeFontFamily }); }} />}
    <div className="flex items-center gap-2">
      <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1" style={codeFontStyle({ codeFontFamily, codeFontSize: size })}>{t("desktop.settingsDialog.codeFont.sample")}</code>
      <Button type="button" variant="outline" size="sm" onClick={() => {
        setCustom(false);
        setFamily(defaultPrefs.codeFontFamily);
        setSize(defaultPrefs.codeFontSize);
        void save({ codeFontFamily: defaultPrefs.codeFontFamily, codeFontSize: defaultPrefs.codeFontSize });
      }}>{t("desktop.settingsDialog.codeFont.reset")}</Button>
    </div>
  </FieldGroup>;
}

function FieldGroup({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  useTranslation();
  return (
    <section className="grid gap-4">
      <h3 className="flex items-center gap-3 text-sm font-semibold tracking-wide text-foreground">
        <span>{title}</span>
        {hint ? (
          <HoverTip label={hint}>
            <Button variant="ghost" size="icon-xs" aria-label={t("common.aboutNamed", { name: title })} className="text-muted-foreground">
              <InfoIcon />
            </Button>
          </HoverTip>
        ) : null}
        <span className="h-px flex-1 bg-border" />
      </h3>
      {children}
    </section>
  );
}

const CUSTOM_TOOL = "__custom__";

function ToolPicker({
  id,
  label,
  value,
  tools,
  ready,
  onChange,
  emptyLabel,
}: {
  emptyLabel?: string;
  id: string;
  label: string;
  value: string;
  tools: GuiTool[];
  ready: boolean;
  onChange: (value: string) => void;
}) {
  useTranslation();
  const [customOverride, setCustomOverride] = useState<boolean | null>(null);
  const [probe, setProbe] = useState<{ value: string; found: boolean } | null>(null);
  const known = tools.some((tool) => tool.id === value);
  const choices = tools.filter((tool) => tool.installed);
  const custom = customOverride ?? (ready && value !== "" && !known);
  const trimmed = value.trim();
  const missing = custom && trimmed !== "" && probe?.value === trimmed && !probe.found;

  useEffect(() => {
    if (!custom || !trimmed) return;
    let cancelled = false;
    const handle = window.setTimeout(() => {
      void gitApi
        .guiToolFound(trimmed)
        .then((found) => {
          if (!cancelled) setProbe({ value: trimmed, found });
        })
        .catch(() => {
          if (!cancelled) setProbe({ value: trimmed, found: true });
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [custom, trimmed]);

  const selected = custom ? CUSTOM_TOOL : value;
  const selectedLabel = custom
    ? t("desktop.settingsDialog.custom_executable")
    : (tools.find((tool) => tool.id === value)?.name ?? (value ? value : (emptyLabel ?? t("desktop.settingsDialog.none"))));

  if (!ready) {
    return <PickerSkeleton id={id} label={label} accessory />;
  }

  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <div className="flex items-center gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button id={id} type="button" variant="outline" className="min-w-0 flex-1 justify-between font-normal">
            <span className="truncate">{selectedLabel}</span>
            <ChevronDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
          <DropdownMenuItem
            onClick={() => {
              setCustomOverride(false);
              onChange("");
            }}
          >
            <span className="min-w-4">{selected === "" ? <CheckIcon className="size-3.5" /> : null}</span>
            {(emptyLabel ?? t("desktop.settingsDialog.none"))}</DropdownMenuItem>
          {choices.map((tool) => (
            <DropdownMenuItem
              key={tool.id}
              onClick={() => {
                setCustomOverride(false);
                onChange(tool.id);
              }}
            >
              <span className="min-w-4">{selected === tool.id ? <CheckIcon className="size-3.5" /> : null}</span>
              {tool.name}
            </DropdownMenuItem>
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onClick={() => {
              setCustomOverride(true);
              if (tools.some((tool) => tool.id === value)) onChange("");
            }}
          >
            <span className="min-w-4">{selected === CUSTOM_TOOL ? <CheckIcon className="size-3.5" /> : null}</span>
            {t("desktop.settingsDialog.custom_executable")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <SupportList items={tools.map((tool) => ({ id: tool.id, name: tool.name, available: tool.installed }))} />
      </div>
      {custom ? (
        <div className="flex gap-2">
          <Input
            aria-label={t("common.executablePath", { name: label })}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            placeholder={t("desktop.settingsDialog.path_to_an_executable")}
            spellCheck={false}
            className="min-w-0 flex-1"
          />
          <span className="size-8 shrink-0" />
        </div>
      ) : null}
      {missing ? (
        <p className="flex items-center gap-1.5 text-xs text-destructive" role="alert">
          <CircleAlertIcon className="size-3.5 shrink-0" />
          {t("desktop.settingsDialog.executable_not_found")}</p>
      ) : null}
    </div>
  );
}

function SelectField<T extends string>({
  id,
  label,
  value,
  options,
  onChange,
  ready = true,
}: {
  id: string;
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (value: T) => void;
  ready?: boolean;
}) {
  if (!ready) return <PickerSkeleton id={id} label={label} />;
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            className="w-full justify-between font-normal"
          >
            <span>{options.find((option) => option.id === value)?.label ?? options[0]?.label}</span>
            <ChevronDownIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-(--radix-dropdown-menu-trigger-width)">
          {options.map((option) => (
            <DropdownMenuItem key={option.id} onClick={() => onChange(option.id)}>
              <span className="min-w-4">
                {option.id === value ? <CheckIcon className="size-3.5" /> : null}
              </span>
              {option.label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function PickerSkeleton({id, label, accessory = false}: {id:string; label:string; accessory?:boolean}) {
  return <div className="grid gap-2" role="status" aria-label={t("common.loadingNamed", {name:label})}>
    <Label htmlFor={id}>{label}</Label>
    <div className="flex items-center gap-2"><Skeleton className="h-8 min-w-0 flex-1" />{accessory ? <Skeleton className="size-8 shrink-0" /> : null}</div>
  </div>;
}

function NavButton({
  active,
  icon,
  onClick,
  children,
}: {
  active: boolean;
  icon: ReactNode;
  onClick: () => void;
  children: string;
}) {

  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm [&_svg]:size-4 [&_svg]:shrink-0",
        active ? "bg-muted text-foreground" : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
      )}
      onClick={onClick}
    >
      {icon}
      {children}
    </button>
  );
}

const shortcutLabels: Record<ShortcutId, string> = {
  palette: "desktop.commandPalette.command_palette",
  openRepository: "desktop.commandPalette.open_local_repository",
  closeRepository: "desktop.commandPalette.close_repository",
  nextTab: "desktop.commandPalette.next_tab",
  previousTab: "desktop.commandPalette.previous_tab",
  depotTree: "shortcutSettings.depotTree",
  workspaceTree: "shortcutSettings.workspaceTree",
  workspaces: "p4.editWorkspace",
  streams: "p4.streams.title",
  refreshWorkspace: "desktop.commandPalette.refresh_workspace",
  viewChanges: "p4.pending",
  viewHistory: "p4.submitted",
  viewStash: "p4.shelves.title",
  viewFiles: "desktop.commandPalette.go_to_workspace",
  checkout: "p4.checkOut",
  diff: "shortcutSettings.diff",
  submitDialog: "shortcutSettings.review",
  fetch: "desktop.commandPalette.get_latest",
  openInEditor: "desktop.appHeader.open_in_editor",
  openTerminal: "desktop.appHeader.open_terminal",
  settings: "common.settings",
};

function ShortcutRow({ id, keys, custom, disabled, reservedKey }: {
  id: ShortcutId; keys: string[]; custom: boolean; disabled: boolean; reservedKey?: string;
}) {
  const { t } = useTranslation();
  const command = t(shortcutLabels[id]);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!recording) return;
    function record(event: KeyboardEvent) {
      if (isComposingKey(event) || (event.key === "Tab" && !event.ctrlKey && !event.metaKey)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat || ["Control", "Meta", "Shift", "Alt", "AltGraph"].includes(event.key)) return;
      if (event.key === "Escape") {
        setRecording(false);
        setError("");
        return;
      }
      const combo = recordedCombo(event);
      if (!combo) return setError(t("shortcutSettings.invalid"));
      try {
        setShortcut(id, combo);
        setRecording(false);
        setError("");
      } catch (cause) {
        setError(shortcutError(cause, t("shortcutSettings.saveError")));
      }
    }
    window.addEventListener("keydown", record, true);
    return () => window.removeEventListener("keydown", record, true);
  }, [id, recording, t]);

  function reset() {
    try {
      setShortcut(id, null);
      setError("");
    } catch (cause) {
      setError(shortcutError(cause, t("shortcutSettings.saveError")));
    }
  }

  return <div className="py-1.5">
    <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-28 flex-1 text-sm">{command}</span>
      <Button variant={recording ? "secondary" : "outline"} size="sm" disabled={disabled}
        aria-label={t("shortcutSettings.record", { command })} aria-pressed={recording}
        onBlur={() => {
          setRecording(false);
          setError("");
        }}
        onClick={event => {
          event.currentTarget.focus();
          setRecording(!recording);
          setError("");
        }}>
        {recording ? t("shortcutSettings.press") : keys.length ? keys.map(key => <Kbd key={key}>{key}</Kbd>) : t("shortcutSettings.unassigned")}
      </Button>
      <Button variant="ghost" size="icon-sm" disabled={disabled || (!custom && !reservedKey)} onClick={reset}
        aria-label={t("shortcutSettings.reset", { command })} title={t("shortcutSettings.reset", { command })}>
        <RotateCcwIcon />
      </Button>
    </div>
    {error && <p role="alert" className="mt-1 text-sm text-destructive">{error}</p>}
    {!error && reservedKey && <p role="status" className="mt-1 text-sm text-destructive">{t("shortcutSettings.reserved", { key: reservedKey })}</p>}
  </div>;
}

function shortcutError(error: unknown, fallback: string) {
  if (error instanceof ReservedShortcut) return t("shortcutSettings.reserved", { key: formatCombo(error.combo) });
  return error instanceof ShortcutConflict ? t("shortcutSettings.conflict", {
    key: formatCombo(error.combo), first: t(shortcutLabels[error.first]), second: t(shortcutLabels[error.second]),
  }) : fallback;
}

function ShortcutSettings({ onEdit }: { onEdit?: () => void }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [{ bindings, rejected }, setSettings] = useState(readShortcutSettings);
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => watchShortcuts(() => {
    setSettings(readShortcutSettings());
    setError("");
  }), []);

  async function load(file: File | null) {
    setLoading(true);
    setError("");
    try {
      if (file && (!file.size || file.size > shortcutFileLimit)) throw new Error("Invalid file size");
      const xml = file ? await file.text() : null;
      if (!input.current) return;
      const count = saveShortcuts(xml);
      toast.success(count ? t("p4.keysImported", { count }) : t("shortcutSettings.restored"));
    } catch (cause) {
      setError(shortcutError(cause, t(file ? "p4.keysError" : "shortcutSettings.saveError")));
    } finally {
      setLoading(false);
    }
  }

  const search = query.trim().toLowerCase();
  const rows = shortcutIds.filter(id => t(shortcutLabels[id]).toLowerCase().includes(search)
    || [...shortcutCombos(bindings, id), rejected[id]].some(combo => combo && [formatCombo(combo), formatCombo(combo, false)]
      .some(label => label.toLowerCase().includes(search))));
  return <div className="grid min-w-0 gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <input ref={input} type="file" className="hidden" accept=".xml" disabled={loading} onChange={event => {
        const file = event.target.files?.[0];
        event.target.value = "";
        if (file) void load(file);
      }} />
      {onEdit && <Button variant="outline" size="sm" onClick={onEdit}>{t("shortcutSettings.edit")}</Button>}
      <Button variant="outline" size="sm" disabled={loading} onClick={() => input.current?.click()}>{t("p4.keysImport")}</Button>
      <Button variant="ghost" size="sm" disabled={loading} onClick={() => void load(null)}>
        {t(onEdit ? "p4.keysReset" : "shortcutSettings.restore")}
      </Button>
    </div>
    <p className="text-xs text-muted-foreground">{t("shortcutSettings.importHint")}</p>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {!onEdit && <>
      <Input type="search" value={query} onChange={event => setQuery(event.target.value)}
        placeholder={t("shortcutSettings.search")} aria-label={t("shortcutSettings.search")} />
      <div className="divide-y">
        {!rows.length && <p role="status" className="py-4 text-center text-sm text-muted-foreground">{t("shortcutSettings.empty")}</p>}
        {rows.map(id => <ShortcutRow key={id} id={id} disabled={loading} custom={!!bindings[id]}
          reservedKey={rejected[id] && formatCombo(rejected[id])}
          keys={shortcutCombos(bindings, id).map(combo => formatCombo(combo))} />)}
      </div>
    </>}
  </div>;
}
