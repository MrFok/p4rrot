import { useCallback } from "react";
import { useExpansion, useExpansionScope, type ExpansionOwner } from "@/state/use-p4-expansion";

export function usePreviewHidden(owner: ExpansionOwner, panel: "workspace" | "pending" | "submitted" | "shelves" | "tree") {
  const scope = useExpansionScope(owner);
  const [saved, update] = useExpansion(scope, "preview." + panel);
  const setHidden = useCallback((hidden: boolean) => update(() => hidden ? ["hidden"] : []), [update]);
  return [saved?.includes("hidden") ?? false, setHidden] as const;
}
