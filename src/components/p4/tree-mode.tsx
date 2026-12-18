import { SegmentedControl } from "@/components/ui/segmented-control";
import { useWorkspaceSelect } from "@/state/workspace-context";
import { useTranslation } from "@/i18n";

export function TreeMode({
  mode,
  onMode,
}: {
  mode: "workspace" | "depot";
  onMode?: (mode: "workspace" | "depot") => void;
}) {
  const { t } = useTranslation();
  const order = useWorkspaceSelect(state => state.prefs.p4TreeOrder);
  const workspace = { value: "workspace", label: t("p4.workspace") } as const;
  const depot = { value: "depot", label: t("p4.depot"), disabled: !onMode } as const;
  return (
    <SegmentedControl
      label={t("p4.fileTree")}
      value={mode}
      onChange={onMode ?? (() => {})}
      options={order === "workspaceFirst" ? [workspace, depot] : [depot, workspace]}
    />
  );
}
