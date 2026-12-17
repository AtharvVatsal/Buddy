import { Expand, Maximize, Minus, Plus, Scan } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";

const MIN = 0.2;
const MAX = 3;
const STEP = 1.2;

interface View {
  x: number;
  y: number;
  k: number;
}

const clamp = (k: number) => Math.min(MAX, Math.max(MIN, k));

/** Room kept free along the bottom for the legend and the zoom controls, which sit over the drawing. */
export const OVERLAY_ROOM = 72;
const EDGE = 12;

/** The view that shows the whole drawing in a box, above the controls, never enlarged past its real size. */
export function fitView(boxW: number, boxH: number, width: number, height: number): View {
  if (!boxW || !boxH) return { x: 0, y: 0, k: 1 };
  const roomH = Math.max(1, boxH - EDGE - OVERLAY_ROOM);
  const k = clamp(Math.min(1, (boxW - 2 * EDGE) / width, roomH / height));
  return { k, x: (boxW - width * k) / 2, y: EDGE + (roomH - height * k) / 2 };
}

interface Props {
  width: number;
  height: number;
  label: string;
  /** Called on a click on the empty background (not a drag). */
  onBackground: () => void;
  onFullScreen?: () => void;
  className?: string;
  children: ReactNode;
  /** Rendered in the bottom-left corner over the drawing. */
  legend?: ReactNode;
}

/**
 * A pannable, zoomable view of an SVG drawing. Drag the background to move; zoom with the buttons, or with Ctrl/⌘ and
 * the wheel (a plain wheel keeps scrolling the page). Opens fitted to its space, never enlarged past its real size.
 */
export function Viewport({ width, height, label, onBackground, onFullScreen, className, children, legend }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);

  const fit = useCallback(() => {
    const el = box.current;
    setView(fitView(el?.clientWidth ?? 0, el?.clientHeight ?? 0, width, height));
  }, [width, height]);

  useLayoutEffect(fit, [fit]);

  /** Zooms by a factor around a point in the box (its centre by default), keeping that point still. */
  const zoomBy = useCallback((factor: number, at?: { x: number; y: number }) => {
    const el = box.current;
    const px = at?.x ?? (el?.clientWidth ?? 0) / 2;
    const py = at?.y ?? (el?.clientHeight ?? 0) / 2;
    setView((v) => {
      const k = clamp(v.k * factor);
      return { k, x: px - ((px - v.x) * k) / v.k, y: py - ((py - v.y) * k) / v.k };
    });
  }, []);

  const actualSize = () => {
    const el = box.current;
    const w = el?.clientWidth ?? 0;
    const h = el?.clientHeight ?? 0;
    setView({ k: 1, x: w > width ? (w - width) / 2 : 12, y: h > height ? (h - height) / 2 : 12 });
  };

  // a non-passive listener, so Ctrl/⌘ + wheel zooms the drawing instead of the page
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (ev: WheelEvent) => {
      if (!ev.ctrlKey && !ev.metaKey) return;
      ev.preventDefault();
      const r = el.getBoundingClientRect();
      zoomBy(Math.exp(-ev.deltaY / 300), { x: ev.clientX - r.left, y: ev.clientY - r.top });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  const control = "grid size-8 place-items-center rounded-control text-muted transition-colors hover:bg-line hover:text-fg";
  return (
    <div className={cn("relative overflow-hidden rounded-panel border border-line bg-canvas", className)}>
      <div
        ref={box}
        className="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
        onPointerDown={(ev) => {
          if (ev.button !== 0 || (ev.target as Element).closest("[data-node]")) return;
          drag.current = { x: ev.clientX, y: ev.clientY, vx: view.x, vy: view.y, moved: false };
          ev.currentTarget.setPointerCapture?.(ev.pointerId);
        }}
        onPointerMove={(ev) => {
          const d = drag.current;
          if (!d) return;
          const dx = ev.clientX - d.x;
          const dy = ev.clientY - d.y;
          if (!d.moved && Math.hypot(dx, dy) < 3) return;
          d.moved = true;
          setView((v) => ({ ...v, x: d.vx + dx, y: d.vy + dy }));
        }}
        onPointerUp={(ev) => {
          const d = drag.current;
          drag.current = null;
          if (d && !d.moved && !(ev.target as Element).closest("[data-node]")) onBackground();
        }}
        onPointerCancel={() => (drag.current = null)}
      >
        <svg role="group" aria-label={label} className="block h-full w-full" style={{ fontFamily: "var(--font-sans)" }}>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>{children}</g>
        </svg>
      </div>

      {legend ? <div className="pointer-events-none absolute bottom-3 left-3">{legend}</div> : null}

      <div className="absolute bottom-3 right-3 flex items-center gap-0.5 rounded-control border border-line-strong bg-surface/95 p-0.5 shadow-lg shadow-black/30">
        <button type="button" aria-label="Zoom out" title="Zoom out" className={control} onClick={() => zoomBy(1 / STEP)}>
          <Minus className="size-4" />
        </button>
        <span className="w-12 text-center text-[12px] tabular-nums text-muted">{Math.round(view.k * 100)}%</span>
        <button type="button" aria-label="Zoom in" title="Zoom in" className={control} onClick={() => zoomBy(STEP)}>
          <Plus className="size-4" />
        </button>
        <span aria-hidden className="mx-0.5 h-5 w-px bg-line-strong" />
        <button type="button" aria-label="Fit to view" title="Fit to view" className={control} onClick={fit}>
          <Scan className="size-4" />
        </button>
        <button type="button" aria-label="Actual size" title="Actual size (100%)" className={control} onClick={actualSize}>
          <Maximize className="size-4" />
        </button>
        {onFullScreen ? (
          <button type="button" aria-label="Full screen" title="Full screen" className={control} onClick={onFullScreen}>
            <Expand className="size-4" />
          </button>
        ) : null}
      </div>
    </div>
  );
}
