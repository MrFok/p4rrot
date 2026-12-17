import { invoke } from "@tauri-apps/api/core";
import { Columns2Icon, FileDiffIcon, HistoryIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { DiffCode } from "@/components/diff-code";
import { DiffSearchBar, DiffSearchButton, DiffSearchScope } from "@/components/diff-search";
import { ExactTime } from "@/components/revision-meta";
import { Button } from "@/components/ui/button";
import { setLanguagePreference, useTranslation } from "@/i18n";
import { CodeFontContext } from "@/lib/code-font";
import { isChange } from "@/lib/diff-select";
import type { AppPrefs } from "@/types/git";
import type { P4FileSource, P4OpenedDiff, P4RevisionPage } from "@/types/p4";
import { ChangeNumber, SubmittedHistoryMarker } from "./change-badge";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./p4-file-window.css";

export type FileWindowTarget = { kind: "history"; path: string }
  | Extract<P4FileSource, { kind: "opened" | "revision" | "shelf" }>;

interface FileDocument {
  client: string;
  target: FileWindowTarget;
  display: Pick<AppPrefs, "language" | "codeFontFamily" | "codeFontSize" | "diffSplit" | "diffIgnoreWhitespace">;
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
    <main className="file-window flex h-full min-h-0 flex-col text-sm">
      <header className="flex shrink-0 items-center gap-3 border-b bg-muted/30 px-4 py-3">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 font-medium">
            {history ? t("p4.fileHistoryAction") : t("p4.diff")}
            {target.kind === "revision" && <span>#{target.revision}</span>}
            {target.kind === "shelf" && <>{t("p4.shelved")} <ChangeNumber id={target.changeId} /></>}
            {target.kind === "opened" && t("p4.workspace")}
            <span className="truncate text-xs text-muted-foreground">{client}</span>
          </h1>
          <p className="mt-1 select-text font-mono text-xs wrap-anywhere">{target.path}</p>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground">{t("p4.readOnlyWindow")}</span>
      </header>
      {content.kind === "history" ? <History page={content.page} /> : <Diff diff={content.diff} initialSplit={display.diffSplit} />}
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

function Diff({ diff, initialSplit }: { diff: P4OpenedDiff; initialSplit: boolean }) {
  const { t } = useTranslation();
  const [split, setSplit] = useState(initialSplit);
  if ("unavailable" in diff) return <p role="alert" className="p-4">{t(`p4.previewUnavailable.${diff.unavailable}`)}</p>;
  if (diff.binary) return <div className="p-4">
    {t("p4.binaryFile")}
    {diff.truncated && <p role="alert" className="text-destructive">{t("diffReview.incomplete")}</p>}
  </div>;
  if (!diff.truncated && !diff.lines.some(isChange)) return <p className="p-4">{t("p4.noTextDifferences")}</p>;
  return <DiffSearchScope className="flex-1" lines={diff.lines.map(line => line.kind === "hunk" ? "" : line.content.replace(/\r/g, ""))}>
    <div className="flex shrink-0 items-center justify-end gap-1 border-b px-2 py-1">
      <DiffSearchButton />
      <Button size="icon-xs" variant={split ? "secondary" : "ghost"} aria-label={t("git-files.sideBySide")} aria-pressed={split} onClick={() => setSplit(!split)}>
        <Columns2Icon />
      </Button>
    </div>
    <DiffSearchBar />
    <DiffCode diff={diff} split={split} compact={false} />
  </DiffSearchScope>;
}
