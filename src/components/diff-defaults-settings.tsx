import { Checkbox } from "@/components/ui/checkbox";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Label } from "@/components/ui/label";
import { useTranslation } from "@/i18n";
import type { AppPrefs } from "@/types/git";

type DiffPrefs = Pick<AppPrefs, "diffSplit" | "diffCompact" | "diffIgnoreWhitespace">;

export function DiffDefaultsSettings({ prefs, save }: {
  prefs: DiffPrefs;
  save: (patch: Partial<DiffPrefs>) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const layout = prefs.diffCompact ? "compact" : prefs.diffSplit ? "split" : "unified";
  return (
    <section className="grid gap-4">
      <h3 className="flex items-center gap-3 text-sm font-semibold tracking-wide text-foreground">
        {t("diffDefaults.title")}
        <span className="h-px flex-1 bg-border" />
      </h3>
      <div className="grid gap-2">
        <Label htmlFor="diff-layout">{t("diffDefaults.layout")}</Label>
        <ChoiceSelect
          id="diff-layout"
          value={layout}
          options={[
            { value: "unified", label: t("diffDefaults.unified") },
            { value: "split", label: t("git-files.sideBySide") },
            { value: "compact", label: t("diffReview.compact") },
          ]}
          onValueChange={value => {
            void save(value === "compact" ? { diffCompact: true } : { diffCompact: false, diffSplit: value === "split" });
          }}
        />
      </div>
      <Label>
        <Checkbox checked={prefs.diffIgnoreWhitespace}
          onCheckedChange={checked => { void save({ diffIgnoreWhitespace: checked === true }); }} />
        {t("git-files.hideWhitespace")}
      </Label>
    </section>
  );
}
