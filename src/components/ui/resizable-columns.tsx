import { createContext, useContext, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { useTranslation } from "@/i18n";
import { cn } from "@/lib/utils";

type Limits = Record<string, { min: number; max: number }>;
type Widths = Record<string, number>;

export function columnWidths<T extends string>(
  columns: Record<T, { min: number; max: number; initial: string }>,
  [primary, secondary]: [T, T],
  available: string,
  fillMin: number,
) {
  const space = `${available} - ${fillMin}px`;
  function width(name: T, reserved: string) {
    const { min, max, initial } = columns[name];
    return `clamp(${min}px, var(--${name}-width, ${initial}), min(${max}px, ${space} - ${reserved}))`;
  }
  const first = width(primary, `${columns[secondary].min}px`);
  return [first, width(secondary, first)] as const;
}

function readWidths(key: string, limits: Limits): Widths {
  const widths: Widths = {};
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "{}");
    for (const [name, { min, max }] of Object.entries(limits)) {
      const width = saved?.[name];
      if (Number.isFinite(width) && width >= min && width <= max) widths[name] = width;
    }
  } catch {
    return {};
  }
  return widths;
}

const Columns = createContext<{
  limits: Limits;
  resize: (name: string, width?: number) => void;
  preview: (name: string, width?: number) => void;
} | null>(null);

export function ResizableColumns({ storageKey, limits, className, children }: {
  storageKey: string;
  limits: Limits;
  className?: string;
  children: ReactNode;
}) {
  const [widths, setWidths] = useState(() => readWidths(storageKey, limits));
  const [draft, setDraft] = useState<Widths>({});
  const style = Object.fromEntries(Object.entries({ ...widths, ...draft })
    .map(([name, width]) => [`--${name}-width`, `${width}px`])) as CSSProperties;

  function resize(name: string, width?: number) {
    const next = { ...widths };
    if (width === undefined) delete next[name];
    else next[name] = width;
    setDraft({});
    setWidths(next);
    try {
      if (Object.keys(next).length) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
    } catch {
      // Storage may be unavailable in a restricted WebView.
    }
  }

  function preview(name: string, width?: number) {
    setDraft(width === undefined ? {} : { [name]: width });
  }

  return <Columns.Provider value={{ limits, resize, preview }}>
    <div className={className} style={style}>{children}</div>
  </Columns.Provider>;
}

export function ColumnResizeHandle({ name, label, edge = "right", className }: {
  name: string;
  label: string;
  edge?: "left" | "right";
  className?: string;
}) {
  const { t } = useTranslation();
  const { limits, resize, preview } = useContext(Columns)!;
  const { min, max } = limits[name];
  const ref = useRef<HTMLSpanElement>(null);
  const drag = useRef<{ id: number; x: number; width: number } | null>(null);
  const [size, setSize] = useState({ width: min, available: max });
  const direction = edge === "left" ? -1 : 1;
  const clamp = (width: number) => Math.max(min, Math.min(size.available, Math.round(width)));

  function cancel(event: PointerEvent) {
    if (drag.current?.id !== event.pointerId) return;
    drag.current = null;
    preview(name);
  }

  useLayoutEffect(() => {
    const cell = ref.current!.parentElement!;
    const fill = cell.parentElement!.querySelector<HTMLElement>("[data-column-fill]")!;
    function measure() {
      const width = cell.offsetWidth;
      if (!width) return;
      const available = Math.min(max, width + fill.offsetWidth - Number(fill.dataset.columnFill));
      setSize({ width, available: Math.max(width, available) });
    }
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(cell);
    observer.observe(fill);
    return () => observer.disconnect();
  }, [max]);

  return <span ref={ref} role="separator" tabIndex={0} aria-orientation="vertical"
    aria-label={t("common.resizeColumn", { column: label })} title={t("common.resizeColumnHint")}
    aria-valuemin={min} aria-valuemax={size.available} aria-valuenow={size.width}
    aria-valuetext={t("common.columnWidth", { width: size.width })}
    className={cn("absolute inset-y-0 z-10 flex w-3 touch-none cursor-col-resize items-center justify-center select-none",
      "after:h-3.5 after:w-px after:bg-muted-foreground/40 hover:after:bg-foreground focus-visible:ring-1 focus-visible:ring-inset focus-visible:outline-hidden focus-visible:after:bg-foreground active:after:bg-foreground",
      edge === "left" ? "-left-1.5" : "-right-1.5", className)}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || drag.current) return;
      event.preventDefault();
      event.currentTarget.focus({ preventScroll: true });
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { id: event.pointerId, x: event.clientX, width: event.currentTarget.parentElement!.offsetWidth };
    }}
    onPointerMove={event => {
      const start = drag.current;
      if (start?.id === event.pointerId) preview(name, clamp(start.width + direction * (event.clientX - start.x)));
    }}
    onPointerUp={event => {
      const start = drag.current;
      if (start?.id !== event.pointerId) return;
      drag.current = null;
      const width = clamp(start.width + direction * (event.clientX - start.x));
      if (width === start.width) preview(name);
      else resize(name, width);
    }}
    onPointerCancel={cancel}
    onLostPointerCapture={cancel}
    onDoubleClick={() => resize(name)}
    onKeyDown={event => {
      if (event.altKey || event.ctrlKey || event.metaKey || drag.current) return;
      const current = event.currentTarget.parentElement!.offsetWidth;
      const step = direction * (event.shiftKey ? 1 : 8);
      let width: number | undefined;
      switch (event.key) {
        case "ArrowLeft": width = clamp(current - step); break;
        case "ArrowRight": width = clamp(current + step); break;
        case "Home": width = min; break;
        case "End": width = size.available; break;
        case "Enter": break;
        default: return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (width !== current) resize(name, width);
    }}
  />;
}
