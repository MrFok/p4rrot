import { useEffect, useState, type ReactNode } from "react";
import { CopyIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { SegmentedControl } from "@/components/ui/segmented-control";
import { useTranslation } from "@/i18n";
import { p4Api } from "@/lib/p4";
import type { P4Connection } from "@/types/p4";

type Source = { connection: P4Connection; id: string };

export function JobKey({ connection, id, disabled }: Source & { disabled: boolean }) {
  const { t } = useTranslation();
  return (
    <Dialog key={JSON.stringify([connection.port, connection.user, connection.client, connection.root, id])}>
      <DialogTrigger asChild>
        <Button variant="link" size="xs" className="min-w-0 justify-self-start px-0 font-mono"
          disabled={disabled} aria-label={t("p4.jobs.view", { id })}>
          <span className="truncate">{id}</span>
        </Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="sm:max-w-lg">
        <JobPanel connection={connection} id={id} />
      </DialogContent>
    </Dialog>
  );
}

function ReadJob<T>({ connection, id, load, children }: Source & {
  load: (connection: P4Connection, id: string) => Promise<T>;
  children: (result: T) => ReactNode;
}) {
  const { t } = useTranslation();
  const [result, setResult] = useState<{ data: T } | "failed" | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    load(connection, id).then(
      data => { if (active) setResult({ data }); },
      () => { if (active) setResult("failed"); },
    );
    return () => { active = false; };
  }, [connection, id, load, attempt]);

  if (!result) return <p role="status">{t("p4.loading")}</p>;
  if (result === "failed") return (
    <div role="alert" className="flex items-center justify-between gap-2 text-xs">
      {t("p4.jobs.detailFailed")}
      <Button size="sm" variant="outline" onClick={() => { setResult(null); setAttempt(n => n + 1); }}>{t("p4.jobs.retry")}</Button>
    </div>
  );
  return children(result.data);
}

function JobPanel({ connection, id }: Source) {
  const { t } = useTranslation();
  const [tab, setTab] = useState<"summary" | "changes">("summary");
  const [expanded, setExpanded] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(id);
      toast.success(t("p4.jobs.copied"));
    } catch {
      toast.error(t("p4.couldNotCopy"));
    }
  }

  return <>
    <div className="flex items-center gap-2 pr-8">
      <DialogTitle className="truncate font-mono">{id}</DialogTitle>
      <Button size="icon-xs" variant="ghost" aria-label={t("p4.jobs.copy")} onClick={() => void copy()}><CopyIcon /></Button>
    </div>
    <ReadJob connection={connection} id={id} load={p4Api.jobDetail}>{job => {
      const [title, ...body] = job.description.split("\n");
      return <>
        <div className="grid gap-2 [overflow-wrap:anywhere]">
          <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
            {job.status && <span className="rounded bg-muted px-2 py-1 font-medium text-foreground">{job.status}</span>}
            {job.user && <span>{t("p4.jobs.user")}: {job.user}</span>}
            {job.priority && <span>{t("p4.jobs.priority")}: {job.priority}</span>}
          </div>
          <h3 className="max-h-24 overflow-y-auto font-medium">{title}</h3>
        </div>
        <SegmentedControl label={id} value={tab} onChange={setTab} className="justify-self-start"
          options={[{ value: "summary", label: t("p4.jobs.summary") }, { value: "changes", label: t("p4.jobs.changes") }]} />
        <div className="max-h-[42dvh] overflow-y-auto text-[13px] whitespace-pre-wrap [overflow-wrap:anywhere]">
          {tab === "summary" ? body.join("\n").trim() : (
            <ReadJob connection={connection} id={id} load={p4Api.jobChanges}>{changes => <>
              {!changes.length && <p>{t("p4.jobs.none")}</p>}
              {changes.slice(0, 50).map(change => (
                <div key={change} className="border-b py-1">
                  <Button size="sm" variant="ghost" aria-expanded={expanded === change}
                    onClick={() => setExpanded(expanded === change ? "" : change)}>#{change}</Button>
                  {expanded === change && <ReadJob connection={connection} id={change} load={p4Api.describe}>
                    {({ change }) => <p className="px-2 py-1">{change.description}</p>}
                  </ReadJob>}
                </div>
              ))}
              {changes.length > 50 && <p>{t("p4.jobs.limit")}</p>}
            </>}</ReadJob>
          )}
        </div>
      </>;
    }}</ReadJob>
  </>;
}
