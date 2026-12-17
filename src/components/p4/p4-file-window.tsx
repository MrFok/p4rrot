import { ReadOnlyDiff } from "./p4-read-only-diff";
import { invoke } from "@tauri-apps/api/core";
import { FileDiffIcon, HistoryIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { ExactTime } from "@/components/revision-meta";
import { Button } from "@/components/ui/button";
import { setLanguagePreference, useTranslation } from "@/i18n";
import { CodeFontContext } from "@/lib/code-font";
import type { FileWindowDisplay, FileWindowTarget, PinnedDiffTarget } from "@/lib/p4-file-window";
import type { P4OpenedDiff, P4RevisionPage } from "@/types/p4";
import { ChangeNumber, SubmittedHistoryMarker } from "./change-badge";

interface FileDocument {
  client: string;
  target: FileWindowTarget | PinnedDiffTarget;
  display: FileWindowDisplay;
  content: { kind: "history"; page: P4RevisionPage } | { kind: "diff"; diff: P4OpenedDiff };
}

export default function FileWindow() {
  const { t } = useTranslation();
  const [view, setView] = useState<FileDocument | "error" | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      void invoke<FileDocument>("read_file_window").then(document => {
        if (!active) return;
        setLanguagePreference(document.display.language);
        setView(document);
      }).catch(() => { if (active) setView("error"); });
    });
    return () => { active = false; };
  }, [attempt]);

  if (!view) return <p role="status" className="p-4 text-sm text-muted-foreground">{t("common.loading")}</p>;
  if (view === "error") return <div role="alert" className="flex items-center gap-3 p-4 text-sm">
    {t("p4.viewFailed")}
    <Button size="sm" variant="outline" onClick={() => { setView(null); setAttempt(value => value + 1); }}>{t("common.retry")}</Button>
  </div>;

  const { target, display, client, content } = view;
  const history = target.kind === "history";
  const Icon = history ? HistoryIcon : FileDiffIcon;
  return <CodeFontContext.Provider value={display}>
    <main className="flex h-full min-h-0 flex-col text-sm">
      <header className="flex shrink-0 items-center gap-3 border-b bg-muted/30 px-4 py-3">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 font-medium">
            <span>{history ? t("p4.fileHistoryAction") : target.kind === "pinned" ? t("p4.fileWindow.pinnedDiff") : t("p4.diff")}</span>
            {target.kind === "revision" && <span>#{target.revision}</span>}
            {target.kind === "shelf" && <>{t("p4.shelved")} <ChangeNumber id={target.changeId} /></>}
            {target.kind === "opened" && t("p4.workspace")}
            <span className="truncate text-xs text-muted-foreground">{client}</span>
          </h1>
          <p className="mt-1 select-text font-mono text-xs wrap-anywhere">{target.path}</p>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground">{t("p4.readOnlyWindow")}</span>
      </header>
      {content.kind === "history" ? <History page={content.page} /> : <ReadOnlyDiff target={target} diff={content.diff} display={display} />}
    </main>
  </CodeFontContext.Provider>;
}

function History({ page }: { page: P4RevisionPage }) {
  const { t } = useTranslation();
  if (!page.revisions.length) return <p className="p-4">{t("p4.noRevisions")}</p>;
  return <ol className="min-h-0 select-text overflow-auto">
    {page.revisions.map((revision, index) => (
      <li key={revision.depotPath + "#" + revision.rev} className="flex gap-3 border-b px-4">
        <SubmittedHistoryMarker before={index > 0} after={index < page.revisions.length - 1} />
        <div className="min-w-0 flex-1 py-3">
          <div className="flex items-center gap-3 text-xs">
            <span className="font-mono font-medium">#{revision.rev}</span>
            <ChangeNumber id={revision.change} />
            <span className="truncate">{revision.user}</span>
            <span className="text-muted-foreground">{revision.action}</span>
            <ExactTime time={revision.time} className="ml-auto" />
          </div>
          <p className="mt-1 whitespace-pre-wrap wrap-anywhere">{revision.description}</p>
        </div>
      </li>
    ))}
    {page.next && <li className="p-3 text-center text-xs text-muted-foreground">{t("p4.recentRevisions", { count: page.revisions.length })}</li>}
  </ol>;
}
