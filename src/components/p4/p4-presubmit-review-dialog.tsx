import { useEffect, useRef, useState } from "react";
import { ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useTranslation } from "@/i18n";
import { cancelReview, recheckReview, reviewChangelist } from "@/lib/p4";
import type { P4Changelist, P4Connection } from "@/types/p4";
import type { ReviewReport, ReviewSource } from "@/types/p4-presubmit";

type Props = {
  change: P4Changelist;
  connection: P4Connection;
  selectedPaths: string[];
  shelfPaths?: string[];
};

export function InlineReview({ change, connection, selectedPaths, shelfPaths }: Props) {
  const shelf = change.id !== "default" && change.shelved;
  const opened = !shelf || !!change.stream || change.files.some(file => !file.shelved);
  const source = shelf && opened ? null : shelf ? "shelved" : "opened";
  const paths = {
    opened: opened ? selectedPaths : [],
    shelved: !shelf ? [] : opened ? shelfPaths ?? [] : selectedPaths,
  };
  const selected = new Set(paths.opened);
  const revisions = change.files.filter(file => !file.shelved && selected.has(file.depotPath))
    .map(file => [file.depotPath, file.action, file.rev, file.status]);
  const scope = JSON.stringify([connection, change.id, source, revisions, change.stream, [...paths.opened].sort(), [...paths.shelved].sort()]);
  return <ReviewSession key={scope} changeId={change.id} connection={connection} paths={paths} initialSource={source} />;
}

function ReviewSession({ changeId, connection, paths, initialSource }: {
  changeId: string;
  connection: P4Connection;
  paths: Record<ReviewSource, string[]>;
  initialSource: ReviewSource | null;
}) {
  const { t } = useTranslation();
  const [source, setSource] = useState(initialSource);
  const [report, setReport] = useState<ReviewReport | null>(null);
  const [state, setState] = useState<"running" | "failed" | "cancelled" | "stale" | "selectionChanged" | null>(null);
  const [dismissed, setDismissed] = useState(new Set<string>());
  const active = useRef<string | null>(null);
  const running = state === "running";
  const status = state ?? report?.status;

  function cancel() {
    const id = active.current;
    active.current = null;
    if (id) void cancelReview(id).catch(() => {});
  }
  useEffect(() => cancel, []);

  async function run(target: ReviewSource, recheck = false) {
    const selectedPaths = paths[target];
    if (!selectedPaths.length || active.current) return;
    const runId = crypto.randomUUID();
    active.current = runId;
    const request = { connection, changeId, source: target, selectedPaths, runId };
    setSource(target);
    setState("running");
    if (!recheck) setReport(null);
    try {
      if (recheck && report) {
        const current = await recheckReview(request, report.snapshotId);
        if (active.current === runId) setState(current ? null : "stale");
      } else {
        const result = await reviewChangelist(request);
        if (active.current === runId) {
          setReport(result);
          setState(null);
        }
      }
    } catch (error) {
      if (active.current === runId) setState(error === "selection_changed" ? "selectionChanged" : "failed");
    } finally {
      if (active.current === runId) active.current = null;
    }
  }

  const label = t(status ? "p4.review.rerun" : "p4.review.title");
  return <section aria-label={t("p4.review.title")} className="grid min-w-0 grid-cols-1 gap-2 text-xs">
    <div className="flex flex-wrap items-center gap-2">
      {running ? (
        <Button size="sm" variant="outline" onClick={() => { cancel(); setState("cancelled"); }}>{t("p4.cancel")}</Button>
      ) : initialSource ? (
        <Button size="sm" variant="outline" disabled={!paths[initialSource].length} onClick={() => void run(initialSource)}>{label}</Button>
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size="sm" variant="outline">{label}<ChevronDownIcon /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent aria-label={t("p4.review.choose")}>
            {(["opened", "shelved"] as const).map(value =>
              <DropdownMenuItem key={value} disabled={!paths[value].length} onSelect={() => void run(value)}>
                {t(`p4.review.${value}`)}
              </DropdownMenuItem>)}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {report && source && !state && <Button size="sm" variant="ghost" onClick={() => void run(source, true)}>{t("p4.review.recheck")}</Button>}
      <span role="status" className="font-medium">
        {status && source && <><span className="text-muted-foreground">{t(`p4.review.${source}`)} · </span>{t(`p4.review.${status}`)}</>}
      </span>
    </div>
    {report && <Results key={report.snapshotId} report={report} dismissed={dismissed} toggle={id => setDismissed(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    })} />}
  </section>;
}

function Results({ report, dismissed, toggle }: { report: ReviewReport; dismissed: Set<string>; toggle: (key: string) => void }) {
  const { t } = useTranslation();
  const [severity, setSeverity] = useState("");
  const [rule, setRule] = useState("");
  const [file, setFile] = useState("");
  const [focus, setFocus] = useState<number | null>(null);
  const rows = useRef<(HTMLLIElement | null)[]>([]);
  const { files, findings, snapshotId } = report;
  const key = (index: number) => snapshotId + ":" + index;
  const active = focus === null ? null : findings[focus];
  return <div className="min-w-0 space-y-2">
    <p>{t("p4.review.summary", {
      files: files.length, excluded: files.filter(f => f.excluded).length, total: findings.length,
      dismissed: findings.filter((_, i) => dismissed.has(key(i))).length,
    })}</p>
    <ul className="max-h-40 overflow-auto overscroll-y-none rounded-md border p-2">
      {files.map((item, i) => <li key={item.path} ref={el => { rows.current[i] = el; }}
        className={active?.file === i ? "break-all bg-accent" : "break-all"}>
        <bdi>{item.path}</bdi> · {item.action} · {item.base ? "#" + item.base : t("p4.review.noBase")}
        {item.excluded && <span className="text-destructive"> · {t(`p4.review.${item.excluded}`)}</span>}
        {active?.file === i && <mark> {active.line && ":" + active.line} {t(`p4.review.${active.rule}`)} {active.evidence}</mark>}
      </li>)}
    </ul>
    {!!findings.length && <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2 [&>select]:min-w-0 [&>select]:rounded-md [&>select]:border [&>select]:bg-background [&>select]:p-1">
      <select aria-label={t("p4.review.severity")} value={severity} onChange={e => setSeverity(e.target.value)}>
        <option value="">{t("p4.review.severity")}</option>
        {[...new Set(findings.map(f => f.severity))].map(s => <option key={s} value={s}>{t(`p4.review.${s}`)}</option>)}
      </select>
      <select aria-label={t("p4.review.rule")} value={rule} onChange={e => setRule(e.target.value)}>
        <option value="">{t("p4.review.rule")}</option>
        {[...new Set(findings.map(f => f.rule))].map(r => <option key={r} value={r}>{t(`p4.review.${r}`)}</option>)}
      </select>
      <select aria-label={t("p4.review.file")} value={file} onChange={e => setFile(e.target.value)}>
        <option value="">{t("p4.review.file")}</option>
        {[...new Set(findings.map(f => f.file))].map(i => <option key={i} value={i}>{files[i].path}</option>)}
      </select>
    </div>}
    <div className="max-h-56 overflow-y-auto overscroll-y-none">{findings.map((item, i) => {
      if ((severity && severity !== item.severity) || (rule && rule !== item.rule) || (file && file !== String(item.file))) return null;
      const hidden = dismissed.has(key(i));
      return <div key={i} className="flex items-center justify-between gap-3 border-b py-2">
        <button type="button" className={hidden ? "break-all text-left line-through" : "break-all text-left"}
          onClick={() => { setFocus(i); rows.current[item.file]?.scrollIntoView?.({ block: "nearest" }); }}>
          {t(`p4.review.${item.severity}`)} · {t(`p4.review.${item.rule}`)} {item.evidence}
          <span className="block text-xs text-muted-foreground"><bdi>{files[item.file].path}</bdi>{item.line && ":" + item.line}</span>
        </button>
        <Button size="xs" variant="outline" onClick={() => toggle(key(i))}>{t(hidden ? "p4.review.restore" : "p4.review.dismiss")}</Button>
      </div>;
    })}</div>
  </div>;
}
