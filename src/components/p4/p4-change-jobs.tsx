import { useEffect, useId, useMemo, useState } from "react";
import { useWindowedRows } from "@/lib/use-windowed-rows";
import { useTranslation } from "react-i18next";
import { PlusIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Input } from "@/components/ui/input";
import { HoverTip } from "@/components/ui/tooltip";
import { JobKey, JobPanel } from "./p4-job-detail";
import { changeSummary, p4Api } from "@/lib/p4";
import { useJobRefresh } from "./use-job-refresh";
import { readJobTitles, titles as cachedTitles } from "@/lib/p4-job-cache";
import type { P4ChangeJobs, P4Connection, P4JobPage } from "@/types/p4";

export type JobDraft = P4ChangeJobs & {
  originalLinks: P4ChangeJobs["links"];
  preference: string;
  savedPreference: string;
};

export async function refreshJobDraft(connection: P4Connection, id: string, draft: JobDraft) {
  const current = await p4Api.changeJobs(connection, id);
  if (current.description !== draft.description || current.defaultStatus !== draft.defaultStatus ||
    current.statuses.length !== draft.statuses.length || current.statuses.some((status, i) => status !== draft.statuses[i]) ||
    current.links.length !== draft.originalLinks.length || current.links.some(({ id, status }, i) =>
      id !== draft.originalLinks[i].id || status !== draft.originalLinks[i].status)) return null;
  return { ...draft, fingerprint: current.fingerprint };
}

function preferenceKey({ port, user, client }: P4Connection) {
  return "p4rrot.fixStatus." + JSON.stringify([port, user, client]);
}

function readPreference(connection: P4Connection, statuses: string[]) {
  try {
    const saved = localStorage.getItem(preferenceKey(connection));
    if (saved && statuses.includes(saved)) return saved;
  } catch { return ""; }
  return "";
}

export function useChangeJobs(connection: P4Connection | null | undefined, id: string, initial?: JobDraft) {
  const source = JSON.stringify([connection, id]);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{ source: string; draft: JobDraft | null }>();
  const draft = result?.source === source ? result.draft : initial ?? null;
  const failed = result?.source === source && result.draft === null;
  useEffect(() => {
    if (!connection || initial) return;
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      p4Api.changeJobs(connection, id).then(form => {
        if (!active) return;
        const preference = readPreference(connection, form.statuses);
        setResult({ source, draft: { ...form, originalLinks: form.links, preference, savedPreference: preference } });
      }, () => { if (active) setResult({ source, draft: null }); });
    });
    return () => { active = false; };
  }, [connection, id, initial, source, attempt]);

  function retry() {
    if (!failed) return;
    setResult(undefined);
    setAttempt(value => value + 1);
  }

  function setDraft(next: JobDraft) {
    setResult({ source, draft: next });
  }

  function savePreference() {
    if (!connection || !draft || draft.savedPreference === draft.preference) return;
    try {
      const key = preferenceKey(connection);
      if (draft.preference) localStorage.setItem(key, draft.preference);
      else localStorage.removeItem(key);
    } catch { /* Local preferences may be unavailable after a successful submit. */ }
  }

  return { draft, setDraft, failed, retry, savePreference };
}

type ChangeJobsProps = {
  connection: P4Connection;
  draft: JobDraft;
  onChange: (next: JobDraft) => void;
  disabled: boolean;
};

export function ChangeJobs(props: ChangeJobsProps) {
  return <JobSession key={JSON.stringify([props.connection, props.draft.fingerprint])} {...props} />;
}

function JobSession(props: ChangeJobsProps) {
  const refresh = useJobRefresh(props.connection);
  return <JobFields key={String(refresh.blocked)} refresh={refresh} {...props} />;
}

const jobRowPitch = 28;
const summaryBatchSize = 3;

function titleSnapshot(source: { connection: P4Connection; ids: string[] }) {
  const titles = new Map<string, string>();
  for (const id of source.ids) {
    const description = cachedTitles.peek(source.connection, id);
    if (description) titles.set(id, changeSummary(description));
  }
  return titles;
}

function useJobTitles(connection: P4Connection, links: JobDraft["links"], refresh: ReturnType<typeof useJobRefresh>) {
  const { viewportRef, start, end } = useWindowedRows(links.length, jobRowPitch, 1, 128);
  const source = useMemo(() => ({
    connection, refresh,
    ids: [...new Set(links.slice(start, end).map(link => link.id))]
      .filter(id => /^[\p{L}\p{N}_.-]+$/u.test(id) && new TextEncoder().encode(id).length <= 256),
  }), [connection, links, start, end, refresh]);
  const [loaded, setLoaded] = useState<{ source: typeof source; titles: Map<string, string> }>();
  const titles = loaded?.source === source ? loaded.titles : titleSnapshot(source);
  useEffect(() => {
    if (source.refresh.blocked) return;
    let active = true;
    async function load() {
      for (let i = 0; active && i < source.ids.length; i += summaryBatchSize) {
        const batch = source.ids.slice(i, i + summaryBatchSize);
        await readJobTitles(source.connection, batch, query => p4Api.searchJobs(source.connection, query));
        if (!active) return;
        setLoaded({ source, titles: titleSnapshot(source) });
      }
    }
    void load();
    return () => { active = false; };
  }, [source]);

  function remember(job: P4JobPage["jobs"][number]) {
    cachedTitles.remember(connection, job.id, job.description);
  }
  return { titles, remember, viewportRef };
}

function JobFields({ connection, draft, onChange, disabled, refresh }: ChangeJobsProps & { refresh: ReturnType<typeof useJobRefresh> }) {
  const { t } = useTranslation();
  const defaultId = useId();
  const statusId = useId();
  const [override, setOverride] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const browseLabel = t(browsing ? "p4.jobs.hide" : "p4.jobs.browse");
  const panelId = useId();
  const [detail, setDetail] = useState<{ id: string; source: string; trigger: HTMLButtonElement } | null>(null);
  function jobKey(id: string, source: "linked" | "search") {
    return <JobKey id={id} disabled={disabled} panelId={panelId}
      selected={detail?.id === id && detail.source === source}
      onSelect={trigger => setDetail(trigger && { id, source, trigger })} />;
  }
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<P4JobPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const { links, statuses, preference, defaultStatus } = draft;
  const { titles, remember, viewportRef } = useJobTitles(connection, links, refresh);
  const selected = new Set(links.map(link => link.id));
  const options = statuses.map(value => ({ value, label: value === "same" ? t("p4.jobs.same") : value }));
  const mixed = links.some(link => link.status !== links[0].status);
  const status = mixed ? "" : links[0]?.status || override || preference || defaultStatus || "";
  const newStatus = statuses.includes(status) ? status : "";

  async function search() {
    if (loading || disabled) return;
    setLoading(true);
    setFailed(false);
    setPage(null);
    try {
      setPage(await p4Api.searchJobs(connection, query.trim()));
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="grid min-w-0 gap-2 border-t pt-3 text-xs">
      <div className="flex items-center gap-1">
        <h3 className="font-medium">{t("p4.jobs.title", { count: links.length })}</h3>
        <HoverTip label={browseLabel}>
          <Button variant="ghost" size="icon-xs" disabled={disabled} aria-label={browseLabel} aria-expanded={browsing} onClick={() => {
            if (!browsing && !page) void search();
            if (browsing && detail?.source === "search") setDetail(null);
            setBrowsing(!browsing);
          }}>
            {browsing ? <XIcon /> : <PlusIcon />}
          </Button>
        </HoverTip>
      </div>
      {links.length > 0 && (
        <div ref={viewportRef} className="grid max-h-32 min-w-0 grid-cols-1 gap-1 overflow-y-auto overscroll-y-none">
          {links.map(link => {
            const title = titles.get(link.id);
            return (
              <div key={link.id} className="flex min-w-0 items-center gap-2">
                <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,max-content)_minmax(0,1fr)] items-center gap-2">
                  {jobKey(link.id, "linked")}
                  {title && <span className="truncate text-muted-foreground" title={title}>{title}</span>}
                </div>
                {mixed && <span className="text-muted-foreground">{link.status === "same" ? t("p4.jobs.same") : link.status}</span>}
                <Button variant="ghost" size="xs" disabled={disabled} aria-label={t("p4.jobs.remove", { id: link.id })}
                  onClick={() => onChange({ ...draft, links: links.filter(item => item.id !== link.id) })}>
                  {t("p4.jobs.unlink")}
                </Button>
              </div>
            );
          })}
        </div>
      )}
      {browsing && (
        <>
          <div className="flex items-center gap-2">
            <Input type="search" autoFocus className="h-8 min-w-0" maxLength={1024} value={query} disabled={disabled} readOnly={loading}
              aria-label={t("p4.jobs.query")} placeholder={t("p4.jobs.query")}
              onChange={event => { setQuery(event.target.value); setPage(null); setFailed(false); }}
              onKeyDown={event => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (!event.nativeEvent.isComposing) void search();
                }
              }}
            />
            <Button variant="outline" size="sm" disabled={disabled || loading} onClick={() => void search()}>
              {t("p4.jobs.search")}
            </Button>
          </div>
          {loading && <p role="status">{t("p4.jobs.loading")}</p>}
          {failed && <p role="alert" className="text-destructive">{t("p4.jobs.searchFailed")}</p>}
          {page && (
            <div className="grid max-h-40 gap-1 overflow-y-auto overscroll-y-none">
              {!page.jobs.length && <p role="status">{t("p4.jobs.empty")}</p>}
              {page.jobs.map(job => (
                <div key={job.id} className="flex min-w-0 items-center gap-2 border-b py-1">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">{jobKey(job.id, "search")}<span className="truncate">{job.status}</span></div>
                    <p className="truncate text-muted-foreground" title={job.description}>{job.description}</p>
                  </div>
                  <Button size="xs" variant="outline" disabled={disabled || !newStatus || selected.has(job.id)}
                    aria-label={selected.has(job.id) ? undefined : t("p4.jobs.linkJob", { id: job.id })}
                    onClick={() => {
                      if (!newStatus) return;
                      remember(job);
                      onChange({ ...draft, links: [...links, { id: job.id, status: newStatus }] });
                    }}>
                    {t(selected.has(job.id) ? "p4.jobs.linked" : "p4.jobs.link")}
                  </Button>
                </div>
              ))}
              {page.more && <p className="text-muted-foreground">{t("p4.jobs.more")}</p>}
            </div>
          )}
        </>
      )}
      {detail && <div id={panelId}><JobPanel key={detail.id} connection={connection} id={detail.id} close={() => {
        setDetail(null);
        detail.trigger.focus();
      }} /></div>}
      {(browsing || links.length > 0) && (options.length ? (
        <div className="grid grid-cols-2 gap-3 border-t pt-3">
          <div className="grid min-w-0 content-end gap-1.5">
            <label htmlFor={statusId}>{t("p4.jobs.onSubmit")}</label>
            <ChoiceSelect id={statusId} disabled={disabled} value={status} options={options}
              placeholder={mixed ? t("p4.jobs.mixed") : status || t("p4.jobs.choose")}
              onValueChange={value => {
                setOverride(value);
                onChange({ ...draft, links: links.map(link => ({ ...link, status: value })) });
              }}
            />
          </div>
          <div className="grid min-w-0 content-end gap-1.5">
            <label htmlFor={defaultId}>{t("p4.jobs.default")}</label>
            <ChoiceSelect id={defaultId} disabled={disabled} value={preference}
              options={[{ value: "", label: defaultStatus ? t("p4.jobs.server", { status: defaultStatus }) : t("p4.jobs.choose") }, ...options]}
              onValueChange={value => onChange({ ...draft, preference: value })}
            />
          </div>
        </div>
      ) : <p className="text-muted-foreground">{t("p4.jobs.noStatuses")}</p>)}
    </section>
  );
}
