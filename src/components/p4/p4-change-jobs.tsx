import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SearchIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ChoiceSelect } from "@/components/ui/choice-select";
import { Input } from "@/components/ui/input";
import { JobKey } from "./p4-job-detail";
import { p4Api } from "@/lib/p4";
import type { P4ChangeJobs, P4Connection, P4JobPage } from "@/types/p4";

type JobDraft = P4ChangeJobs & { preference: string; savedPreference: string };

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

export function useChangeJobs(connection: P4Connection | null | undefined, id: string) {
  const [draft, setDraft] = useState<JobDraft | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!connection) return;
    let active = true;
    p4Api.changeJobs(connection, id).then(form => {
      if (!active) return;
      const preference = readPreference(connection, form.statuses);
      setDraft({ ...form, preference, savedPreference: preference });
    }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [connection, id]);

  function savePreference() {
    if (!connection || !draft || draft.savedPreference === draft.preference) return;
    try {
      const key = preferenceKey(connection);
      if (draft.preference) localStorage.setItem(key, draft.preference);
      else localStorage.removeItem(key);
    } catch { /* Local preferences may be unavailable after a successful submit. */ }
  }

  return { draft, setDraft, failed, savePreference };
}

export function ChangeJobs({
  connection, draft, onChange, disabled,
}: {
  connection: P4Connection;
  draft: JobDraft;
  onChange: (next: JobDraft) => void;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const defaultId = useId();
  const statusId = useId();
  const [override, setOverride] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState<P4JobPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const { links, statuses, preference, defaultStatus } = draft;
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
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">{t("p4.jobs.title", { count: links.length })}</h3>
        <Button variant="outline" size="sm" disabled={disabled} aria-expanded={browsing} onClick={() => {
          if (!browsing && !page) void search();
          setBrowsing(!browsing);
        }}>
          <SearchIcon />{t(browsing ? "p4.jobs.hide" : "p4.jobs.browse")}
        </Button>
      </div>
      {links.length > 0 && (
        <div className="grid gap-1">
          <div className="grid max-h-32 gap-1 overflow-y-auto">
            {links.map(link => (
              <div key={link.id} className="flex min-w-0 items-center justify-between gap-2">
                <JobKey connection={connection} id={link.id} disabled={disabled} />
                {mixed && <span className="ml-auto text-muted-foreground">{link.status === "same" ? t("p4.jobs.same") : link.status}</span>}
                <Button variant="ghost" size="xs" disabled={disabled} aria-label={t("p4.jobs.remove", { id: link.id })}
                  onClick={() => onChange({ ...draft, links: links.filter(item => item.id !== link.id) })}>
                  {t("p4.jobs.unlink")}
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
      {browsing && (
        <>
          <div className="flex items-center gap-2">
            <Input type="search" className="h-8 min-w-0" maxLength={1024} value={query} disabled={disabled || loading}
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
            <div className="grid max-h-40 gap-1 overflow-y-auto">
              {!page.jobs.length && <p role="status">{t("p4.jobs.empty")}</p>}
              {page.jobs.map(job => (
                <div key={job.id} className="flex min-w-0 items-center gap-2 border-b py-1">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><JobKey connection={connection} id={job.id} disabled={disabled} /><span className="truncate">{job.status}</span></div>
                    <p className="truncate text-muted-foreground" title={job.description}>{job.description}</p>
                  </div>
                  <Button size="xs" variant="outline" disabled={disabled || !newStatus || selected.has(job.id)}
                    aria-label={selected.has(job.id) ? undefined : t("p4.jobs.linkJob", { id: job.id })}
                    onClick={() => newStatus && onChange({ ...draft, links: [...links, { id: job.id, status: newStatus }] })}>
                    {t(selected.has(job.id) ? "p4.jobs.linked" : "p4.jobs.link")}
                  </Button>
                </div>
              ))}
              {page.more && <p className="text-muted-foreground">{t("p4.jobs.more")}</p>}
            </div>
          )}
        </>
      )}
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
