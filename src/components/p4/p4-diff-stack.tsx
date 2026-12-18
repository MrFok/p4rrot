import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDownIcon, ChevronUpIcon, XIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTranslation } from "@/i18n";
import { p4Api } from "@/lib/p4";
import { p4DisplayError } from "@/lib/p4-operation-preview";
import { useP4Pick } from "@/state/p4-context";
import { useWorkspaceSelect } from "@/state/workspace-context";
import type { P4Connection, P4FileSource, P4OpenedDiff } from "@/types/p4";
import { P4Diff } from "./p4-diff";

type StackSource = Extract<P4FileSource, { kind: "opened" | "shelf" }>;
export type DiffEntry = { source: StackSource; label: string };

async function read(connection: P4Connection, source: StackSource, ignore: boolean) {
  switch (source.kind) {
    case "opened": return p4Api.openedDiff(connection, source.path, ignore);
    case "shelf": return p4Api.shelfDiff(connection, source.path, source.changeId, ignore);
  }
}

function Page({ connection, source, next, previous }: {
  connection: P4Connection; source: StackSource; next?: () => void; previous?: () => void;
}) {
  const { t } = useTranslation();
  const [attempt, retry] = useState(0);
  const ignore = useWorkspaceSelect(state => state.prefs.diffIgnoreWhitespace);
  const [result, setResult] = useState<{ diff: P4OpenedDiff | null; error?: string; ignore: boolean }>();
  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      void read(connection, source, ignore).then(diff => {
        if (live) setResult({ diff, ignore });
      }, error => {
        if (live) setResult({ diff: null, ignore, error: p4DisplayError(error) });
      });
    }, 60);
    return () => { live = false; clearTimeout(timer); };
  }, [connection, source, ignore, attempt]);
  const current = result?.ignore === ignore ? result : undefined;
  return <P4Diff fileSource={source} diff={current?.diff ?? null} loading={!current}
    error={current?.error} onRetry={() => { setResult(undefined); retry(n => n + 1); }}
    empty={t("p4.noTextDifferences")} onNextFile={next} onPrevFile={previous} />;
}

export function P4DiffStack({ files, onClose }: { files: readonly DiffEntry[]; onClose: () => void }) {
  const { t } = useTranslation();
  const { connection, filesEpoch } = useP4Pick(["connection", "filesEpoch"]);
  const viewport = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const active = Math.min(index, files.length - 1);
  useLayoutEffect(() => {
    const el = viewport.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (el.clientHeight && Math.round(el.scrollTop / el.clientHeight) !== active) el.scrollTop = active * el.clientHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [active]);
  if (!connection || !files.length) return null;
  function go(i: number) {
    const el = viewport.current;
    if (el) el.scrollTop = el.clientHeight * i;
    setIndex(i);
  }
  const start = Math.max(0, active - 1);
  return <div className="absolute inset-0 flex min-h-0 flex-col">
    <div className="flex h-8 shrink-0 items-center gap-1 border-b px-2 text-xs">
      <span className="tabular-nums text-muted-foreground">{active + 1} / {files.length}</span>
      <span className="min-w-0 flex-1 truncate px-1" title={files[active].label}>{files[active].label}</span>
      <Button variant="ghost" size="icon-xs" aria-label={t("p4.stackPrevious")} disabled={!active} onClick={() => go(active - 1)}><ChevronUpIcon /></Button>
      <Button variant="ghost" size="icon-xs" aria-label={t("p4.stackNext")} disabled={active === files.length - 1} onClick={() => go(active + 1)}><ChevronDownIcon /></Button>
      <Button variant="ghost" size="icon-xs" aria-label={t("common.close")} onClick={onClose}><XIcon /></Button>
    </div>
    <div ref={viewport} className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain"
      onScroll={({ currentTarget: el }) => { if (el.clientHeight) setIndex(Math.max(0, Math.round(el.scrollTop / el.clientHeight))); }}>
      <div style={{ height: files.length * 100 + "%" }} />
      {files.slice(start, active + 2).map(({ source }, offset) => {
        const i = start + offset;
        return <section key={JSON.stringify([i, source, filesEpoch, connection])}
          className="absolute inset-x-0 h-full overflow-hidden border-b" style={{ top: i * 100 + "%" }}>
          <Page source={source} connection={connection} next={i + 1 < files.length ? () => go(i + 1) : undefined}
            previous={i > 0 ? () => go(i - 1) : undefined} />
        </section>;
      })}
    </div>
  </div>;
}
