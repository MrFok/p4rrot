import { EditorPicker } from "./editor-picker";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { ChevronDownIcon, MaximizeIcon, ExternalLinkIcon, PilcrowIcon, SquarePenIcon } from "lucide-react";
import { DiffLayoutButtons } from "@/components/diff-layout-buttons";
import { toast } from "sonner";
import { DiffSearchButton } from "@/components/diff-search";
import { Button } from "@/components/ui/button";
import { HoverTip } from "@/components/ui/tooltip";
import { t, useTranslation } from "@/i18n";
import { openDiffEditor, openExternalDiff, type DiffToolSource } from "@/lib/diff-tools";
import { errorMessage } from "@/lib/git";
import { useWorkspacePick } from "@/state/workspace-context";

export function DiffToolbar({ textual, source, cached = false, line = null, compact, allowExternalDiff = true, expand, pin, fingerprint }: {
  textual: boolean;
  cached?: boolean;
  expand?: () => void;
  pin?: () => void;
  fingerprint?: string;
  source?: DiffToolSource | null;
  line?: number | null;
  compact?: boolean;
  allowExternalDiff?: boolean;
}) {
  useTranslation();
  const { prefs, setDiffOptions } = useWorkspacePick(["prefs", "setDiffOptions"]);
  const ignoreWhitespace = prefs.diffIgnoreWhitespace;
  const report = (operation: Promise<unknown>) => { void operation.catch(error => toast.error(errorMessage(error))); };
  const p4 = source?.kind === "perforce";
  const custom = prefs.p4DiffTool && prefs.p4DiffTool !== "p4merge";
  const externalLabel = (p4 || cached) && !custom ? t("p4.openP4Merge") : t("git-files.openDiffTool");
  return <div className="flex shrink-0 items-center gap-1">
    {textual ? <>
      <DiffSearchButton />
      <DiffLayoutButtons split={prefs.diffSplit} compact={compact} onChange={setDiffOptions} />
      <HoverTip label={ignoreWhitespace ? t("git-files.whitespaceHint") : t("git-files.hideWhitespace")}><Button type="button" size="icon-xs" variant={ignoreWhitespace ? "secondary" : "ghost"} disabled={cached} aria-pressed={ignoreWhitespace} aria-label={t("git-files.hideWhitespace")} onClick={() => void setDiffOptions({ ignoreWhitespace: !ignoreWhitespace })}><PilcrowIcon /></Button></HoverTip>
    </> : null}
    {(source || cached) && allowExternalDiff && <div className={p4 || cached ? "flex items-center rounded-md border" : undefined}>
      <HoverTip label={externalLabel}><Button type="button" size="icon-xs" variant="ghost" aria-label={externalLabel} disabled={!source} onClick={() => source && report(openExternalDiff(source, fingerprint))}><ExternalLinkIcon /></Button></HoverTip>
      {cached && expand && <Button size="icon-xs" variant="ghost" disabled className="w-5 rounded-l-none border-l" aria-label={t("p4.diffChoices")}><ChevronDownIcon /></Button>}
      {p4 && (custom || pin || expand) && <DropdownMenu>
        <DropdownMenuTrigger asChild><Button size="icon-xs" variant="ghost" className="w-5 rounded-l-none border-l" aria-label={t("p4.diffChoices")}><ChevronDownIcon /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {pin && <DropdownMenuItem onSelect={pin}>{t("p4.pinDiff")}</DropdownMenuItem>}
          {expand && <DropdownMenuItem onSelect={expand}>{t("p4.diffWindow")}</DropdownMenuItem>}
          <DropdownMenuItem onSelect={() => report(openExternalDiff(source, fingerprint, true))}>{t("p4.openP4Merge")}</DropdownMenuItem>
          {custom && <DropdownMenuItem onSelect={() => report(openExternalDiff(source, fingerprint))}>{prefs.p4DiffTool}</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>}
    </div>}
    {expand && <HoverTip label={t("p4.diffWindow")}><Button variant="ghost" size="icon-xs" aria-label={t("p4.diffWindow")} onClick={expand}><MaximizeIcon /></Button></HoverTip>}
    {cached ? <EditorPicker compact /> : p4 ? <EditorPicker compact open={editorId => report(openDiffEditor(source, line, editorId))} /> : source ? <HoverTip label={t("git-files.openEditor")}><Button type="button" size="icon-xs" variant="ghost" aria-label={t("git-files.openEditor")} onClick={() => report(openDiffEditor(source, line))}><SquarePenIcon /></Button></HoverTip> : null}
  </div>;
}
