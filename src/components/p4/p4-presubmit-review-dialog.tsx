import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useTranslation } from "@/i18n";
import { cancelReview, recheckReview, reviewChangelist } from "@/lib/p4";
import type { P4Changelist, P4Connection } from "@/types/p4";
import type { ReviewReport, ReviewSource } from "@/types/p4-presubmit";

type Props = { change: P4Changelist; connection: P4Connection; onClose: () => void };

export function PresubmitReviewDialog({ change, connection, onClose }: Props) {
  const { t } = useTranslation();
  const shelf = change.id !== "default" && change.shelved;
  const opened = !shelf || !!change.stream || change.files.some(file => !file.shelved);
  const [source, setSource] = useState<ReviewSource | null>(shelf && opened ? null : shelf ? "shelved" : "opened");
  const [report, setReport] = useState<ReviewReport | null>(null);
  const [state, setState] = useState<"running" | "failed" | "cancelled" | "stale" | null>(null);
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

  async function run(recheck = false) {
    if (!source || active.current) return;
    const runId = crypto.randomUUID();
    active.current = runId;
    const request = { connection, changeId: change.id, source, runId };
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
    } catch {
      if (active.current === runId) setState("failed");
    } finally {
      if (active.current === runId) active.current = null;
    }
  }

  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-3xl">
      <DialogHeader>
        <DialogTitle>{t("p4.review.action")} · {change.id}</DialogTitle>
        <DialogDescription>{t("p4.review.description")}</DialogDescription>
      </DialogHeader>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        {(["opened", "shelved"] as const).map(value => (value === "opened" ? opened : shelf) &&
          <label key={value} className="flex items-center gap-2">
            <input type="radio" name="source" checked={source === value} disabled={running}
              onChange={() => { setSource(value); setReport(null); setState(null); }} />
            {t(`p4.review.${value}`)}
          </label>)}
        <strong role="status">{status ? t(`p4.review.${status}`) : !source && t("p4.review.choose")}</strong>
      </div>
      {report && <Results key={report.snapshotId} report={report} dismissed={dismissed} toggle={id => setDismissed(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      })} />}
      <DialogFooter>
        {running ? <Button onClick={() => { cancel(); setState("cancelled"); }}>{t("p4.cancel")}</Button> : <>
          {report && !state && <Button variant="outline" onClick={() => void run(true)}>{t("p4.review.recheck")}</Button>}
          <Button disabled={!source} onClick={() => void run()}>{t(report || state ? "p4.review.rerun" : "p4.review.run")}</Button>
        </>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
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
  return <div className="min-h-0 space-y-3 overflow-auto text-sm">
    <p>{t("p4.review.summary", {
      files: files.length, excluded: files.filter(f => f.excluded).length, total: findings.length,
      dismissed: findings.filter((_, i) => dismissed.has(key(i))).length,
    })}</p>
    <ul className="max-h-40 overflow-auto rounded-md border p-2">
      {files.map((item, i) => <li key={item.path} ref={el => { rows.current[i] = el; }}
        className={active?.file === i ? "break-all bg-accent" : "break-all"}>
        <bdi>{item.path}</bdi> · {item.action} · {item.base ? "#" + item.base : t("p4.review.noBase")}
        {item.excluded && <span className="text-destructive"> · {t(`p4.review.${item.excluded}`)}</span>}
        {active?.file === i && <mark> {active.line && ":" + active.line} {t(`p4.review.${active.rule}`)} {active.evidence}</mark>}
      </li>)}
    </ul>
    {!!findings.length && <div className="grid grid-cols-3 gap-2">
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
    {findings.map((item, i) => {
      if ((severity && severity !== item.severity) || (rule && rule !== item.rule) || (file && file !== String(item.file))) return null;
      const hidden = dismissed.has(key(i));
      return <div key={i} className="flex items-center justify-between gap-3 border-b pb-2">
        <button className={hidden ? "break-all text-left line-through" : "break-all text-left"}
          onClick={() => { setFocus(i); rows.current[item.file]?.scrollIntoView?.({ block: "nearest" }); }}>
          {t(`p4.review.${item.severity}`)} · {t(`p4.review.${item.rule}`)} {item.evidence}
          <span className="block text-xs text-muted-foreground"><bdi>{files[item.file].path}</bdi>{item.line && ":" + item.line}</span>
        </button>
        <Button size="xs" variant="outline" onClick={() => toggle(key(i))}>{t(hidden ? "p4.review.restore" : "p4.review.dismiss")}</Button>
      </div>;
    })}
  </div>;
}
