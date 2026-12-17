import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "@/components/ui/context-menu";
import { Input } from "@/components/ui/input";
import { useTranslation } from "@/i18n";
import { forgetOfflineHistory, loadOfflineHistory, saveOfflineHistory } from "@/lib/p4-offline-history";
import { useP4Pick } from "@/state/p4-context";
import { ChangeItems, CopyItem } from "./p4-menu-items";

export function OfflineHistory({ root }: { root: string }) {
  const { t } = useTranslation();
  const { view, cachedChanges } = useP4Pick(["view", "cachedChanges"]);
  const [saved, setSaved] = useState(() => loadOfflineHistory(root));
  const [filter, setFilter] = useState("");
  const changes = cachedChanges ?? saved;
  const needle = filter.trim().toLowerCase().replace(/^#/, "");
  const history = view === "submitted";
  const rows = (history ? changes?.submitted : changes?.pending)?.filter(change =>
    !needle || change.id.includes(needle) || change.description.toLowerCase().includes(needle) ||
    change.files.some(file => file.depotPath.toLowerCase().includes(needle)));

  function toggleSaved() {
    try {
      if (saved) {
        forgetOfflineHistory(root);
        setSaved(null);
      } else if (cachedChanges) setSaved(saveOfflineHistory(root, cachedChanges));
    } catch {
      toast.error(t("p4.cacheFailed"));
    }
  }

  return <section className="mt-5 border-t pt-3">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="font-semibold">{t(history ? "p4.cachedHistory" : "p4.cachedPending")}</h3>
      <Input className="h-7 min-w-36 flex-1" value={filter} onChange={e => setFilter(e.target.value)}
        aria-label={t("p4.searchCache")} placeholder={t("p4.searchCache")} />
      {changes && <Button size="xs" variant="outline" onClick={toggleSaved}>
        {t(saved ? "p4.clearCache" : "p4.saveCache")}
      </Button>}
    </div>
    <p className="my-2 text-muted-foreground">{t(saved ? "p4.savedHint" : "p4.cachedHint")}</p>
    {rows?.length ? rows.map(change => <ContextMenu key={change.id}><ContextMenuTrigger asChild>
      <details className="border-b py-2">
        <summary className="cursor-pointer truncate" title={change.description}>#{change.id} {change.description.split("\n")[0]}</summary>
        <p className="mt-2 whitespace-pre-wrap break-words text-muted-foreground">{change.description}</p>
        {change.files.map((file, index) => <ContextMenu key={index}><ContextMenuTrigger asChild>
          <p className="break-all font-mono">{file.depotPath}</p>
        </ContextMenuTrigger><ContextMenuContent><CopyItem value={file.depotPath} label={t("p4.copyFilePath")} /></ContextMenuContent></ContextMenu>)}
      </details>
    </ContextMenuTrigger><ContextMenuContent>
      <ChangeItems id={change.id} description={change.description} submitted={false} />
    </ContextMenuContent></ContextMenu>) : <p className="text-muted-foreground">{t(needle ? "p4.noCachedMatches" : "p4.noCache")}</p>}
  </section>;
}
