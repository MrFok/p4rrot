import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ArrowDownFromLineIcon, ArrowUpFromLineIcon, UnfoldVerticalIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DiffReview } from "@/components/diff-review";
import { CONTEXT_STEP, diffChunks, expandContext, type ExpandDirection, type ReviewRow } from "@/lib/diff-chunks";
import { useDiffSearch } from "@/components/diff-search";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ScrollArea } from "@/components/ui/scroll-area";
import { changeRange, hunkChanges, isChange, lineRefs, splitRows } from "@/lib/diff-select";
import { diffLineSpans, hunkLabel, languageFor, styleSpans, textColumns, type StyledSpan, type TextSpan, type TokenRange } from "@/lib/diff-text";
import { searchSpans, type TextMatch } from "@/lib/text-search";
import { useWindowedRows } from "@/lib/use-windowed-rows";
import { useCodeFont } from "@/lib/code-font";
import { cn } from "@/lib/utils";
import type { DiffLine, FileDiff } from "@/types/diff";
import type { LineAction, LineRef } from "@/types/git";

const NO_PICKS: ReadonlySet<number> = new Set();

type Highlighter = (lines: { kind: string; text: string }[], language: string) => TokenRange[][] | null;
let loadedHighlighter: Highlighter | null = null;
function loadHighlighter(): Promise<Highlighter> {
  return import("@/lib/highlight").then((module) => (loadedHighlighter = module.highlightDiff));
}

/** Syntax ranges per line, once the highlighter has loaded; null for unknown languages. */
function useSyntaxRanges(diff: FileDiff, spans: TextSpan[][]) {
  const language = languageFor(diff.path);
  const [highlighter, setHighlighter] = useState<Highlighter | null>(() => loadedHighlighter);
  useEffect(() => {
    if (!language || highlighter) return;
    let live = true;
    void loadHighlighter().then((next) => {
      if (live) setHighlighter(() => next);
    }).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [highlighter, language]);
  return useMemo(() => {
    if (!language || !highlighter) return null;
    const texts = diff.lines.map((line, index) => ({
      kind: line.kind,
      text: (spans[index] ?? []).map((span) => span.text).join(""),
    }));
    return highlighter(texts, language);
  }, [diff, highlighter, language, spans]);
}

export interface DiffLineActions {
  staged: boolean;
  allowDiscard: boolean;
  onApply: (action: LineAction, lines: LineRef[]) => Promise<boolean>;
}

export const DiffCode = memo(function DiffCode({
  diff,
  lineActions,
  split = false,
  compact,
  leftLabel, rightLabel, onNextFile, onPrevFile,
}: {
  diff: FileDiff;
  lineActions?: DiffLineActions;
  split?: boolean;
  compact?: boolean;
  leftLabel?: string;
  rightLabel?: string;
  onNextFile?: () => void;
  onPrevFile?: () => void;
}) {
  const { t, i18n } = useTranslation();
  const formatNumber = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage ?? "en").format, [i18n.resolvedLanguage]);
  const { style, rowHeight } = useCodeFont();
  const search = useDiffSearch();
  const lineSpans = useMemo(() => diffLineSpans(diff.lines), [diff]);
  const syntax = useSyntaxRanges(diff, lineSpans);
  const widest = useMemo(
    () =>
      diff.lines.reduce(
        (max, line) => Math.max(max, textColumns(line.kind === "hunk" ? hunkLabel(line.content) : line.content)),
        0,
      ),
    [diff],
  );
  const hunks = useMemo(() => hunkChanges(diff.lines), [diff]);
  const reviewable = compact !== undefined;
  const [expansion, setExpansion] = useState<{ diff: FileDiff; ranges: Map<number, number> } | null>(null);
  const expanded = expansion?.diff === diff ? expansion.ranges : undefined;
  const pendingExpansion = useRef<{ top: number; focus: boolean; gap: number; direction: ExpandDirection } | null>(null);
  const match = compact ? search?.active?.line : undefined;
  const chunks = useMemo(() => reviewable ? diffChunks(diff, expanded, match) : null, [diff, expanded, match, reviewable]);
  const pairs = useMemo(() => compact ? chunks?.rows : split ? chunks?.full ?? splitRows(diff.lines) : null, [chunks, compact, diff, split]);
  const [paneWidth, setPaneWidth] = useState(0);
  const [ch, setCh] = useState(7.2);
  const digits = useMemo(() => String(diff.lines.reduce(
    (max, line) => Math.max(max, line.oldLineno ?? 0, line.newLineno ?? 0), 0,
  )).length, [diff]);
  const numberWidth = `max(3rem, ${digits}ch + 0.5rem)`;
  const preStyle = { ...style, "--number-width": numberWidth };
  const charsPerSide = useMemo(() => {
    if (!split || paneWidth <= 0) return 0;
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const side = (paneWidth - rem) / 2 - 1.25 * rem - Math.max(3 * rem, digits * ch + rem / 2);
    // One column short, so a rounding miss makes the row taller instead of overlapping the next one.
    return Math.max(1, Math.floor(side / ch) - 1);
  }, [ch, digits, paneWidth, split]);
  const splitHeights = useMemo(() => {
    if (!pairs || compact) return null;
    return pairs.map((row) => {
      if (row.kind !== "pair" || charsPerSide <= 0) return rowHeight;
      const wraps = (index: number | null) => {
        if (index === null) return 1;
        return Math.max(1, Math.ceil(textColumns(diff.lines[index].content) / charsPerSide));
      };
      return Math.max(wraps(row.left), wraps(row.right)) * rowHeight;
    });
  }, [charsPerSide, diff, pairs, compact, rowHeight]);
  const rows = useWindowedRows(
    splitHeights ?? (pairs ? pairs.length : diff.lines.length),
    splitHeights ? 8 : rowHeight,
  );
  const searchOffsets = useMemo(() => {
    if (!splitHeights) return null;
    let offset = 0;
    return splitHeights.map(height => {const top = offset; offset += height; return top;});
  }, [splitHeights]);
  const offsets = useMemo(() => chunks?.hunks.map(hunk => compact ? hunk.compactRow * rowHeight
    : searchOffsets?.[hunk.splitRow] ?? hunk.line * rowHeight) ?? [], [chunks, compact, rowHeight, searchOffsets]);
  const { id: matchId, line: matchLine, start: matchStart, end: matchEnd } = search?.active ?? {};
  const pendingJump = useRef<"requested" | "waitingForRow" | null>(null);
  const viewport = rows.viewport;

  useLayoutEffect(() => {
    const pending = pendingExpansion.current;
    pendingExpansion.current = null;
    if (!pending || !viewport || !compact) return;
    viewport.scrollTo({ top: pending.top });
    if (!pending.focus) return;
    const divider = viewport.querySelector<HTMLElement>(`[data-gap="${pending.gap}"]`);
    const button = divider?.querySelector<HTMLButtonElement>(`[data-expand="${pending.direction}"]`)
      ?? divider?.querySelector<HTMLButtonElement>('[data-expand="all"]');
    const top = pending.gap * rowHeight - viewport.scrollTop;
    const visible = top >= 0 && top + rowHeight <= viewport.clientHeight;
    (visible && button ? button : viewport).focus({ preventScroll: true });
  }, [compact, expanded, rowHeight, viewport]);

  useLayoutEffect(() => {
    pendingJump.current = matchId === undefined ? null : "requested";
  }, [viewport, matchId, matchLine, matchStart, matchEnd, search?.navigationId, diff.path, split, compact, rowHeight, searchOffsets]);

  // A distant match takes two renders: scroll to its virtual row, then align the mark once it mounts.
  useLayoutEffect(() => {
    if (!pendingJump.current || !viewport || matchId === undefined || matchLine === undefined) return;
    const mark = viewport.querySelector<HTMLElement>(`[data-search-match="${matchId}"]`);
    if (mark) {
      pendingJump.current = null;
      mark.scrollIntoView({ block: "nearest", inline: "center" });
    } else if (pendingJump.current === "requested") {
      const index = pairs ? pairs.findIndex(row => row.kind === "hunk" ? row.index === matchLine : row.kind === "pair" && (row.left === matchLine || row.right === matchLine)) : matchLine;
      if (index < 0) return;
      pendingJump.current = "waitingForRow";
      const top = searchOffsets?.[index] ?? index * rowHeight;
      viewport.scrollTo({ top: Math.max(0, top - viewport.clientHeight / 2) });
    }
  });
  // Picks belong to one diff; a reloaded diff starts with none.
  const [picks, setPicks] = useState<{ diff: FileDiff; set: ReadonlySet<number>; anchor: number | null }>(
    () => ({ diff, set: NO_PICKS, anchor: null }),
  );
  const picked = picks.diff === diff ? picks.set : NO_PICKS;
  const anchor = picks.diff === diff ? picks.anchor : null;
  const drag = useRef<{ base: ReadonlySet<number>; from: number; adding: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [pendingDiscard, setConfirmDiscard] = useState<{ diff: FileDiff; indices: number[] } | null>(null);
  const confirmDiscard = pendingDiscard?.diff === diff ? pendingDiscard.indices : null;

  useEffect(() => {
    const end = () => {
      drag.current = null;
    };
    window.addEventListener("mouseup", end);
    return () => window.removeEventListener("mouseup", end);
  }, []);

  useLayoutEffect(() => {
    const node = rows.viewport;
    if (!node || !split || compact) return;
    const measure = () => {
      const pre = node.querySelector("pre");
      const width = pre?.clientWidth || node.clientWidth;
      setPaneWidth((current) => (current === width ? current : width));
      if (!pre) return;
      const context = document.createElement("canvas").getContext("2d");
      if (!context) return;
      context.font = getComputedStyle(pre).font;
      const measured = context.measureText("0").width;
      if (measured > 0) setCh((current) => (current === measured ? current : measured));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [rows.viewport, split, compact, style.fontFamily, style.fontSize]);

  function setPicked(set: ReadonlySet<number>, nextAnchor: number | null) {
    setPicks({ diff, set, anchor: nextAnchor });
  }

  function pressLine(event: MouseEvent, index: number) {
    if (!lineActions || event.button !== 0 || busy) return;
    event.preventDefault();
    if (event.shiftKey && anchor !== null) {
      setPicked(new Set([...picked, ...changeRange(diff.lines, anchor, index)]), anchor);
      return;
    }
    const adding = !picked.has(index);
    const next = new Set(picked);
    if (adding) next.add(index);
    else next.delete(index);
    drag.current = { base: picked, from: index, adding };
    setPicked(next, index);
  }

  function enterLine(event: MouseEvent, index: number) {
    const current = drag.current;
    if (!current || (event.buttons & 1) === 0) return;
    const next = new Set(current.base);
    for (const item of changeRange(diff.lines, current.from, index)) {
      if (current.adding) next.add(item);
      else next.delete(item);
    }
    setPicked(next, current.from);
  }

  async function run(action: LineAction, indices: number[]) {
    if (!lineActions || indices.length === 0) return;
    setBusy(true);
    try {
      if (await lineActions.onApply(action, lineRefs(diff.lines, indices))) setPicked(NO_PICKS, null);
    } finally {
      setBusy(false);
    }
  }

  function request(action: LineAction, indices: number[]) {
    if (action === "discard") setConfirmDiscard({ diff, indices });
    else void run(action, indices);
  }

  const forward: LineAction = lineActions?.staged ? "unstage" : "stage";
  const highlighted = Boolean(syntax);

  function gutterProps(index: number) {
    const line = diff.lines[index];
    if (!lineActions || !isChange(line)) return {};
    return {
      role: "checkbox" as const,
      tabIndex: 0,
      "aria-checked": picked.has(index),
      "aria-label": t("git-files.selectLine", { number: line.newLineno ?? line.oldLineno }),
      onMouseDown: (event: MouseEvent) => pressLine(event, index),
      onMouseEnter: (event: MouseEvent) => enterLine(event, index),
      onKeyDown: (event: KeyboardEvent) => {
        if ((event.key !== " " && event.key !== "Enter") || busy) return;
        event.preventDefault();
        if (event.shiftKey && anchor !== null) {
          setPicked(new Set([...picked, ...changeRange(diff.lines, anchor, index)]), anchor);
          return;
        }
        const next = new Set(picked);
        if (next.has(index)) next.delete(index);
        else next.add(index);
        setPicked(next, index);
      },
    };
  }

  function gutterClass(index: number) {
    const selectable = Boolean(lineActions) && isChange(diff.lines[index]);
    return cn(
      "select-none",
      selectable && "cursor-pointer hover:bg-diff-hunk/15 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
      picked.has(index) && "bg-diff-hunk/25",
    );
  }

  function lineText(index: number, wrap = false) {
    return (
      <DiffLineText
        spans={styleSpans(lineSpans[index] ?? [], syntax?.[index])}
        kind={diff.lines[index].kind}
        wrap={wrap}
        matches={search?.byLine.get(index)}
        active={search?.active?.id}
      />
    );
  }

  function hunkActions(index: number) {
    const hunkLines = hunks.get(index);
    if (!lineActions || !hunkLines?.length) return null;
    return (
      <span className="sticky right-2 ml-auto flex shrink-0 gap-1 pl-4 font-sans">
        <HunkButton disabled={busy} onClick={() => request(forward, hunkLines)}>
          {t(forward === "stage" ? "git-files.stageHunk" : "git-files.unstageHunk")}
        </HunkButton>
        {lineActions.allowDiscard ? (
          <HunkButton disabled={busy} onClick={() => request("discard", hunkLines)}>
            {t("git-files.discardHunk")}
          </HunkButton>
        ) : null}
      </span>
    );
  }

  function unifiedRow(index: number) {
    const line = diff.lines[index];
    return (
      <div
        key={index}
        className={cn(
          "grid h-[1lh] grid-cols-[var(--number-width)_1.25rem_minmax(0,1fr)] px-2",
          rowTone(line, highlighted),
          picked.has(index) && "shadow-[inset_3px_0_0_var(--diff-hunk)]",
        )}
      >
        <span className={cn("col-span-2 grid grid-cols-[var(--number-width)_1.25rem]", gutterClass(index))} {...gutterProps(index)}>
          <span className="pr-2 text-right text-muted-foreground/70 tabular-nums">
            {line.kind === "hunk" ? "" : (line.newLineno ?? line.oldLineno ?? "")}
          </span>
          <span className={cn("text-center", markerTone(line))}>{marker(line)}</span>
        </span>
        {line.kind === "hunk" ? (
          <span className="flex min-w-0 items-center">
            <span className="whitespace-pre">{hunkLabel(line.content)}</span>
            {hunkActions(index)}
          </span>
        ) : (
          lineText(index)
        )}
      </div>
    );
  }

  function splitSide(index: number | null, side: "left" | "right") {
    if (index === null) {
      return <span className={cn("h-full min-h-[1lh] bg-muted/30", side === "right" && "border-l border-border")} />;
    }
    const line = diff.lines[index];
    return (
      <span
        className={cn(
          "grid h-full min-h-[1lh] min-w-0 grid-cols-[var(--number-width)_1.25rem_minmax(0,1fr)] items-start",
          rowTone(line, highlighted),
          picked.has(index) && "shadow-[inset_3px_0_0_var(--diff-hunk)]",
          side === "right" && "border-l border-border",
        )}
      >
        <span
          className={cn("col-span-2 grid grid-cols-[var(--number-width)_1.25rem] self-start", gutterClass(index))}
          {...gutterProps(index)}
        >
          <span className="pr-2 text-right text-muted-foreground/70 tabular-nums">
            {(side === "left" ? line.oldLineno : line.newLineno) ?? ""}
          </span>
          <span className={cn("text-center", markerTone(line))}>{marker(line)}</span>
        </span>
        {compact ? <span className="overflow-clip"><span className="block w-max [transform:translateX(var(--diff-x,0px))]">{lineText(index)}</span></span> : lineText(index, true)}
      </span>
    );
  }

  function splitRow(row: ReviewRow, key: number) {
    if (row.kind === "gap") {
      const hasUpperRow = pairs?.[key - 1]?.kind === "pair";
      const hasLowerRow = pairs?.[key + 1]?.kind === "pair";
      const expand = (direction: ExpandDirection, button: HTMLButtonElement) => {
        if (!viewport) return;
        const { start, count } = expandContext(row, direction);
        const atTop = !hasUpperRow || key * rowHeight <= viewport.scrollTop;
        const keepLower = direction === "above" || (direction === "all" && hasLowerRow && atTop);
        const inserted = count === row.count ? count - 1 : count;
        pendingExpansion.current = {
          top: viewport.scrollTop + (keepLower ? inserted * rowHeight : 0),
          focus: document.activeElement === button,
          gap: direction === "below" ? key + count : key,
          direction,
        };
        setExpansion({ diff, ranges: new Map(expanded).set(start, count) });
      };
      const hidden = { count: row.count, value: formatNumber(row.count) };
      const all = t("diffReview.expandAll", hidden);
      const up = t("diffReview.expandAbove", { count: CONTEXT_STEP });
      const down = t("diffReview.expandBelow", { count: CONTEXT_STEP });
      return (
        <div key={key} data-gap={key} style={{ height: rowHeight }}
          className="flex items-center gap-1 px-2 font-sans text-xs text-muted-foreground select-none">
          <span className="h-px flex-1 bg-border" />
          {hasUpperRow && row.count > CONTEXT_STEP && (
            <Button variant="ghost" size="icon-xs" className="h-full" data-expand="below" title={down} aria-label={down}
              onClick={event => expand("below", event.currentTarget)}>
              <ArrowDownFromLineIcon />
            </Button>
          )}
          <Button variant="ghost" size="xs" className="h-full min-w-0 shrink font-normal tabular-nums"
            data-expand="all" title={all} aria-label={all} onClick={event => expand("all", event.currentTarget)}>
            <UnfoldVerticalIcon />
            <span className="truncate">{t("diffReview.hidden", hidden)}</span>
          </Button>
          {hasLowerRow && row.count > CONTEXT_STEP && (
            <Button variant="ghost" size="icon-xs" className="h-full" data-expand="above" title={up} aria-label={up}
              onClick={event => expand("above", event.currentTarget)}>
              <ArrowUpFromLineIcon />
            </Button>
          )}
          <span className="h-px flex-1 bg-border" />
        </div>
      );
    }
    if (row.kind === "hunk") {
      return (
        <div key={key} className="flex h-[1lh] items-center bg-muted/50 px-2 text-diff-hunk">
          <span className="w-[calc(var(--number-width)+1.25rem)] shrink-0" />
          <span className="min-w-0 flex-1 truncate">{hunkLabel(diff.lines[row.index].content)}</span>
          {hunkActions(row.index)}
        </div>
      );
    }
    return (
      <div
        key={key}
        className="grid min-h-[1lh] w-full grid-cols-[minmax(0,1fr)_minmax(0,1fr)] px-2"
        style={splitHeights ? { height: splitHeights[key] } : undefined}
      >
        {splitSide(row.left, "left")}
        {splitSide(row.right, "right")}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {lineActions && picked.size > 0 ? (
        <div className="flex h-8 shrink-0 items-center gap-2 border-b bg-muted/40 px-3">
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {t("git-files.selectedLines", { count: picked.size, value: formatNumber(picked.size) })}
          </span>
          <Button size="xs" disabled={busy} onClick={() => request(forward, [...picked])}>
            {t(forward === "stage" ? "git-files.stageLines" : "git-files.unstageLines")}
          </Button>
          {lineActions.allowDiscard ? (
            <Button size="xs" variant="outline" disabled={busy} onClick={() => request("discard", [...picked])}>
              {t("git-files.discardLines")}
            </Button>
          ) : null}
          <Button size="xs" variant="ghost" onClick={() => setPicked(NO_PICKS, null)}>
            {t("git-files.clear")}
          </Button>
        </div>
      ) : null}
      {diff.truncated && <div role="alert" className="shrink-0 border-b px-3 py-1.5 text-xs text-destructive">{t("diffReview.incomplete")}</div>}
      {reviewable && <DiffReview viewport={viewport} compact={Boolean(compact)} offsets={offsets} leftLabel={leftLabel} rightLabel={rightLabel} onNextFile={onNextFile} onPrevFile={onPrevFile} />}
      <ScrollArea className="min-h-0 flex-1" gutter={false} viewportRef={rows.viewportRef}
        viewportProps={compact ? { tabIndex: 0 } : undefined}
        onScroll={compact ? event => event.currentTarget.style.setProperty("--diff-x", -event.currentTarget.scrollLeft + "px") : undefined}
        viewportClassName={cn("[overflow-anchor:none]", compact && "[container-type:inline-size] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/50")}>
        <pre
          className={cn("[tab-size:4]", pairs && "w-full")}
          style={{ ...preStyle, minWidth: compact ? `calc(50cqw + ${numberWidth} + 2.25rem + ${widest}ch)` : pairs ? undefined : `calc(${numberWidth} + 2.25rem + ${widest}ch)` }}
        >
          <div className={compact ? "sticky left-0 w-[100cqw]" : undefined}>
            <div className="transition-none" style={{ height: rows.before }} />
            {pairs
              ? pairs.slice(rows.start, rows.end).map((row, offset) => splitRow(row, rows.start + offset))
              : diff.lines.slice(rows.start, rows.end).map((_, offset) => unifiedRow(rows.start + offset))}
            <div className="transition-none" style={{ height: rows.after }} />
          </div>
        </pre>
      </ScrollArea>
      <Dialog open={confirmDiscard !== null} onOpenChange={(open) => !open && setConfirmDiscard(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {t("git-files.discardLineCount", { count: confirmDiscard?.length ?? 0, value: formatNumber(confirmDiscard?.length ?? 0) })}
            </DialogTitle>
            <DialogDescription>
              {t("git-files.discardDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmDiscard(null)}>
              {t("git-files.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                const indices = confirmDiscard ?? [];
                setConfirmDiscard(null);
                void run("discard", indices);
              }}
            >
              {t("git-files.discard")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
});

function HunkButton({
  children,
  disabled,
  onClick,
}: {
  children: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      className="h-4 rounded-sm border border-border/70 bg-background/80 px-1.5 text-[10.5px] leading-none text-foreground hover:bg-muted disabled:opacity-50"
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function rowTone(line: DiffLine, highlighted: boolean) {
  // Syntax colors replace the green and red text; the background still marks the change.
  if (line.kind === "add") return cn("bg-diff-add-bg", highlighted ? "text-foreground" : "text-diff-add");
  if (line.kind === "delete") return cn("bg-diff-del-bg", highlighted ? "text-foreground" : "text-diff-del");
  if (line.kind === "hunk") return "bg-muted/50 text-diff-hunk";
  return undefined;
}

function markerTone(line: DiffLine) {
  if (line.kind === "add") return "text-diff-add";
  if (line.kind === "delete") return "text-diff-del";
  return undefined;
}

function marker(line: DiffLine) {
  if (line.kind === "add") return "+";
  if (line.kind === "delete") return "-";
  return line.kind === "hunk" ? "" : " ";
}

function DiffLineText({ spans, kind, wrap, matches = [], active }: { spans: StyledSpan[]; kind: string; wrap?: boolean; matches?: TextMatch[]; active?: number }) {
  const body = searchSpans(spans, matches).map((span, index) => {
    if (!span.text) return null;
    const tone = span.tone ?? (span.changed ? kind : "");
    const mark = tone === "add" ? "bg-diff-add-char" : tone === "delete" ? "bg-diff-del-char" : undefined;
    return (
      <span key={index} className={cn(mark, span.cls && `tok-${span.cls}`)}>
        {span.match === null ? span.text : <mark data-search-match={span.match} className={cn("rounded-[2px] bg-amber-300/35 text-inherit", span.match === active && "bg-amber-400/80 text-black ring-1 ring-amber-500/70")}>{span.text}</mark>}
      </span>
    );
  });
  return (
    <span className={cn("min-w-0", wrap ? "whitespace-pre-wrap break-all" : "whitespace-pre")}>
      {body.every((part) => part === null) ? " " : body}
    </span>
  );
}
