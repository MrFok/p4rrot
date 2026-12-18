import { useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import { EditorIcon, FileManagerIcon } from "@/components/editor-icons";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { HoverTip } from "@/components/ui/tooltip";
import { useTranslation } from "@/i18n";
import { desktopPlatform } from "@/lib/desktop-platform";
import { gitApi } from "@/lib/git";
import { cn } from "@/lib/utils";
import { reportError } from "@/state/repository-error";
import { useWorkspacePick } from "@/state/workspace-context";
import type { TerminalOption } from "@/types/git";

let availableEditors: Promise<TerminalOption[]> | undefined;

function loadEditors() {
  return availableEditors ??= gitApi.listEditors()
    .then(options => options.filter(option => option.available && option.id !== "system"))
    .catch(error => {
      availableEditors = undefined;
      reportError(error);
      return [];
    });
}

const editorNames = new Map([
  ["vscode", "VS Code"],
  ["vscode-insiders", "VS Code Insiders"],
  ["cursor", "Cursor"],
  ["zed", "Zed"],
  ["sublime", "Sublime Text"],
  ["notepad++", "Notepad++"],
  ["rider", "JetBrains Rider"],
]);

export function EditorPicker({ open, reveal, compact = false }: {
  open?: (editorId: string) => void;
  reveal?: () => void;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const { prefs, prefsReady, updatePrefs } = useWorkspacePick(["prefs", "prefsReady", "updatePrefs"]);
  const [editors, setEditors] = useState<TerminalOption[] | null>(null);
  const [saving, setSaving] = useState(false);
  const current = prefs.editorId;
  const system = t("desktop.settingsDialog.system_default_app");
  const editor = current === "system" ? system : editorNames.get(current) ?? current;
  const platform = desktopPlatform();

  async function choose(editorId: string) {
    if (!open) return;
    if (current === editorId) return open(editorId);
    setSaving(true);
    try {
      const saved = await updatePrefs({ ...prefs, editorId });
      if (saved.editorId === editorId) open(editorId);
    } catch (error) {
      reportError(error);
    } finally {
      setSaving(false);
    }
  }

  const disabled = !open || !prefsReady || saving;
  const size = compact ? "icon-xs" : "icon-sm";
  const chooseLabel = t("desktop.editorPicker.choose");
  return (
    <div className={cn("flex shrink-0 items-center border", compact ? "rounded-md" : "h-7 rounded-lg bg-background")}>
      <HoverTip label={t("desktop.editorPicker.openWith", { editor })}>
        <Button variant="ghost" size={size} className={cn("rounded-r-none", !compact && "h-full w-8")}
          aria-label={t("git-files.openEditor")} disabled={disabled} onClick={() => open?.(current)}>
          <EditorIcon id={current} />
        </Button>
      </HoverTip>
      <DropdownMenu onOpenChange={expanded => {
        if (expanded) void loadEditors().then(setEditors);
      }}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size={size} className={cn("rounded-l-none border-l", compact ? "w-5" : "h-full w-6")}
            disabled={disabled} aria-label={chooseLabel} title={chooseLabel}>
            <ChevronDownIcon className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          {!editors && <DropdownMenuItem disabled>{t("common.loading")}</DropdownMenuItem>}
          <DropdownMenuRadioGroup value={current}>
            {editors?.map(({ id, name }) => (
              <DropdownMenuRadioItem key={id} value={id} onSelect={() => void choose(id)}>
                <EditorIcon id={id} />{editorNames.get(id) ?? name}
              </DropdownMenuRadioItem>
            ))}
            <DropdownMenuRadioItem value="system" onSelect={() => void choose("system")}>
              <EditorIcon id="system" />{system}
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
          {reveal && <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => reveal()}>
              <FileManagerIcon platform={platform} />
              {platform === "windows" ? t("desktop.editorPicker.fileExplorer")
                : platform === "macos" ? t("desktop.editorPicker.finder") : t("desktop.sshKeysSettings.open_folder")}
            </DropdownMenuItem>
          </>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
