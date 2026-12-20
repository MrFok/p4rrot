import { useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { changeSummary, p4Api } from "@/lib/p4";
import type { P4Changelist, P4Connection, P4JobPage } from "@/types/p4";
import { submittedJobs } from "@/lib/p4-job-cache";
import { useJobRefresh } from "./use-job-refresh";
import { ChangeMetadata } from "./p4-change-files";
import { JobKey, JobPanel } from "./p4-job-detail";

function SubmittedJobs({ connection, id }: { connection: P4Connection; id: string }) {
  const { version, blocked } = useJobRefresh(connection);
  return <JobList key={version} connection={connection} id={id} blocked={blocked} />;
}

function JobList({ connection, id, blocked }: { connection: P4Connection; id: string; blocked: boolean }) {
  const { t } = useTranslation();
  const [page, setPage] = useState<P4JobPage | "failed" | undefined>(() =>
    blocked ? "failed" : submittedJobs.peek(connection, id));
  const [attempt, setAttempt] = useState(0);
  const [selected, setSelected] = useState<{ id: string; trigger: HTMLButtonElement } | null>(null);
  const panelId = useId();
  useEffect(() => {
    if (blocked && !attempt) return;
    let active = true;
    p4Api.submittedJobs(connection, id).then(
      result => { if (active) setPage(result); },
      () => { if (active) setPage("failed"); },
    );
    return () => { active = false; };
  }, [connection, id, attempt, blocked]);

  if (!page) return <p role="status" className="text-muted-foreground">{t("p4.jobs.loading")}</p>;
  if (page === "failed") return (
    <div role="alert" className="flex flex-wrap items-center gap-2">
      {t("p4.submittedOverview.jobsFailed")}
      <Button variant="outline" size="xs" onClick={() => {
        setPage(undefined);
        setAttempt(value => value + 1);
      }}>{t("common.retry")}</Button>
    </div>
  );
  return (
    <section className="grid grid-cols-1 gap-1">
      <h3 className="font-medium">{t("p4.jobs.title", { count: page.jobs.length })}</h3>
      {page.jobs.map(job => (
        <div key={job.id} className="flex flex-wrap items-center gap-x-2">
          <JobKey id={job.id} disabled={false} panelId={panelId} selected={selected?.id === job.id}
            onSelect={trigger => setSelected(trigger && { id: job.id, trigger })} />
          <span className="min-w-0 flex-1 basis-32">{changeSummary(job.description)}</span>
          {job.status && <span className="rounded bg-muted px-1.5 py-0.5">{job.status}</span>}
        </div>
      ))}
      {page.more && <p className="text-muted-foreground">{t("p4.submittedOverview.moreJobs", { count: page.jobs.length })}</p>}
      {selected && page.jobs.some(job => job.id === selected.id) && <div id={panelId}>
        <JobPanel key={selected.id} connection={connection} id={selected.id} close={() => {
          setSelected(null);
          selected.trigger.focus();
        }} />
      </div>}
    </section>
  );
}

export function SubmittedOverview({ change, connection }: {
  change: P4Changelist | null;
  connection: P4Connection | null;
}) {
  const { t } = useTranslation();
  if (!change) return <p className="p-4 text-sm text-muted-foreground">{t("p4.selectAChangelist")}</p>;
  const [title, ...body] = change.description.trim().split(/\r?\n/);
  return (
    <section aria-label={t("p4.submittedOverview.title")}
      className="absolute inset-0 space-y-4 overflow-auto overscroll-contain p-3 text-xs [overflow-wrap:anywhere]">
      <div>
        <h2 className="select-text text-sm font-medium">{title || t("p4.changeNumber", { id: change.id })}</h2>
        <ChangeMetadata meta={change} />
        {change.client && <p className="mt-1 text-muted-foreground">{t("p4.workspace")}: {change.client}</p>}
      </div>
      {body.length > 0 && <p className="select-text whitespace-pre-wrap leading-5">{body.join("\n").trimStart()}</p>}
      {connection && <SubmittedJobs key={JSON.stringify([connection, change.id])} connection={connection} id={change.id} />}
    </section>
  );
}
