import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { isComposingKey, isEditableTarget } from "@/lib/shortcuts";

function visible(node: HTMLElement) {
  return node.getClientRects().length > 0 && !node.closest('[hidden], [inert], [aria-hidden="true"]') && getComputedStyle(node).visibility !== "hidden";
}

function ownsShortcut(node: HTMLElement, event: KeyboardEvent) {
  if (event.defaultPrevented || isComposingKey(event) || isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return false;
  if (Array.from(document.querySelectorAll<HTMLElement>('[role="menu"], [role="listbox"], [role="alertdialog"]')).some(visible)) return false;
  const dialog = Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter(visible).at(-1);
  const scopes = Array.from((dialog ?? document).querySelectorAll<HTMLElement>("[data-diff-review]")).filter(visible);
  const focused = event.target instanceof Element ? event.target.closest("[data-diff-search], [data-diff-review]") : null;
  return scopes.includes(node) && (focused ? focused.contains(node) : scopes.length === 1);
}

export function DiffReview({ viewport, compact, offsets, leftLabel, rightLabel, onNextFile, onPrevFile }: {
  viewport: HTMLElement | null;
  compact: boolean;
  offsets: number[];
  leftLabel?: string;
  rightLabel?: string;
  onNextFile?: () => void;
  onPrevFile?: () => void;
}) {
  const { t } = useTranslation();
  const bar = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(0);
  const index = Math.min(position, offsets.length - 1);
  const previousMode = useRef(compact);
  const requested = useRef<number | null>(null);

  function jump(to: number) {
    if (!viewport) return;
    viewport.scrollTo({ top: offsets[to] });
    requested.current = viewport.scrollTop;
  }

  useLayoutEffect(() => {
    if (previousMode.current !== compact && index >= 0) jump(index);
    previousMode.current = compact;
  });

  useEffect(() => {
    if (!viewport) return;
    const scroll = () => {
      if (viewport.scrollTop === requested.current) return;
      requested.current = null;
      const after = offsets.findIndex(top => top > viewport.scrollTop + 1);
      setPosition(Math.max(0, (after < 0 ? offsets.length : after) - 1));
    };
    viewport.addEventListener("scroll", scroll);
    return () => viewport.removeEventListener("scroll", scroll);
  }, [viewport, offsets]);

  function move(to: number) {
    setPosition(to);
    jump(to);
  }
  const prev = index > 0 ? () => move(index - 1) : onPrevFile;
  const next = index + 1 < offsets.length ? () => move(index + 1) : onNextFile;
  useEffect(() => {
    if (!compact || index < 0) return;
    const keydown = (event: KeyboardEvent) => {
      if (!event.altKey || event.shiftKey || event.ctrlKey || event.metaKey) return;
      const action = event.key === "ArrowUp" ? prev : event.key === "ArrowDown" ? next : undefined;
      if (!action || !bar.current || !ownsShortcut(bar.current, event)) return;
      event.preventDefault();
      event.stopPropagation();
      action();
    };
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  });

  if (!compact || index < 0) return null;
  return <div ref={bar} data-diff-review="" className="grid shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-2 border-b bg-muted/30 px-3 py-1 text-xs">
    <span className="truncate" title={leftLabel}>{leftLabel ?? t("diffReview.old")}</span>
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="icon-xs" aria-label={t("diffReview.previous")} title={t("diffReview.previous") + " (Alt+↑)"} disabled={index === 0 && !onPrevFile} onClick={prev}><ChevronUpIcon /></Button>
      <span role="status" className="tabular-nums">{t("diffReview.status", { index: index + 1, total: offsets.length })}</span>
      <Button variant="ghost" size="icon-xs" aria-label={t("diffReview.next")} title={t("diffReview.next") + " (Alt+↓)"} disabled={index === offsets.length - 1 && !onNextFile} onClick={next}><ChevronDownIcon /></Button>
    </div>
    <span className="truncate text-right" title={rightLabel}>{rightLabel ?? t("diffReview.new")}</span>
  </div>;
}
