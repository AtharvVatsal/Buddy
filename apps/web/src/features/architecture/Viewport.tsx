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
/**
 * Parts of the drawing that take their own clicks (components, and the hit lines over arrows). A press on one doesn't
 * start a drag: a drag captures the pointer, and the browser would then give the click to the background instead.
 */
const OWN_POINTER = "[data-node], [data-hit]";

/** The view that shows the whole drawing in a box, above the controls, never enlarged past its real size. */
export function fitView(boxW: number, boxH: number, width: number, height: number): View {
  if (!boxW || !boxH) return { x: 0, y: 0, k: 1 };
  const roomH = Math.max(1, boxH - EDGE - OVERLAY_ROOM);
  const k = clamp(Math.min(1, (boxW - 2 * EDGE) / width, roomH / height));
  return { k, x: (boxW - width * k) / 2, y: EDGE + (roomH - height * k) / 2 };
}

/** Turns a point of the drawing into a point of the box, under the current pan and zoom. */
export type ToScreen = (x: number, y: number) => { x: number; y: number };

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
  /** Drawn over the drawing in the box's own pixels, placed with `toScreen` (a tooltip). */
  overlay?: (toScreen: ToScreen, boxWidth: number) => ReactNode;
  /** A part of the drawing to bring into view, at reading size at least; a new `key` moves there again. */
  focus?: { x: number; y: number; width: number; height: number; key: number } | null;
  /** A simplified copy of the drawing, in its own coordinates, for the map shown while it doesn't all fit. */
  minimap?: ReactNode;
}

/**
 * A pannable, zoomable view of an SVG drawing. Drag the background to move; zoom with the buttons, or with Ctrl/⌘ and
 * the wheel (a plain wheel keeps scrolling the page). Opens fitted to its space, never enlarged past its real size.
 */
export function Viewport({ width, height, label, onBackground, onFullScreen, className, children, legend, overlay, focus, minimap }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [size, setSize] = useState({ w: 0, h: 0 });

  // the box's size, for the map's frame; not every environment (tests) can watch it
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // bring a chosen part into view, centred, zooming in to at least its real size
  useEffect(() => {
    const el = box.current;
    if (!focus || !el) return;
    const w = el.clientWidth;
    const h = el.clientHeight - OVERLAY_ROOM / 2;
    setView((v) => {
      const k = clamp(Math.max(v.k, 1));
      return { k, x: w / 2 - (focus.x + focus.width / 2) * k, y: h / 2 - (focus.y + focus.height / 2) * k };
    });
    // only a new key moves the view: the box is read fresh, and a re-render with the same focus leaves the view alone
  }, [focus?.key]);

  const toScreen: ToScreen = (x, y) => ({ x: view.x + x * view.k, y: view.y + y * view.k });
  /** Centres the view on a point of the drawing (from the map). */
  const centreOn = (x: number, y: number) => {
    const el = box.current;
    const w = el?.clientWidth ?? 0;
    const h = el?.clientHeight ?? 0;
    setView((v) => ({ ...v, x: w / 2 - x * v.k, y: h / 2 - y * v.k }));
  };
  // the part of the drawing in view, in its own coordinates; the map shows only while some of it is out of view
  const seen = { x: -view.x / view.k, y: -view.y / view.k, w: size.w / view.k, h: size.h / view.k };
  const allInView = seen.x <= 1 && seen.y <= 1 && seen.x + seen.w >= width - 1 && seen.y + seen.h >= height - 1;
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

  const control = "grid size-8 place-items-center rounded-control text-muted transition-colors duration-[120ms] hover:bg-hover hover:text-fg";
  return (
    <div className={cn("canvas-grid relative overflow-hidden rounded-panel border border-line bg-canvas", className)}>
      <div
        ref={box}
        className="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
        onPointerDown={(ev) => {
          if (ev.button !== 0 || (ev.target as Element).closest(OWN_POINTER)) return;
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
          if (d && !d.moved && !(ev.target as Element).closest(OWN_POINTER)) onBackground();
        }}
        onPointerCancel={() => (drag.current = null)}
      >
        <svg role="group" aria-label={label} className="block h-full w-full" style={{ fontFamily: "var(--font-sans)" }}>
          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>{children}</g>
        </svg>
      </div>

      {overlay ? overlay(toScreen, size.w || (box.current?.clientWidth ?? 0)) : null}

      {legend ? <div className="pointer-events-none absolute bottom-3 left-3">{legend}</div> : null}

      {minimap && size.w > 0 && !allInView ? (
        <Minimap width={width} height={height} seen={seen} onCentre={centreOn}>
          {minimap}
        </Minimap>
      ) : null}

      <div className="absolute bottom-3 right-3 flex items-center gap-0.5 rounded-control border border-line-strong bg-surface/95 p-0.5 shadow-pop backdrop-blur-sm">
        <button type="button" aria-label="Zoom out" title="Zoom out" className={control} onClick={() => zoomBy(1 / STEP)}>
          <Minus className="size-4" />
        </button>
        <span className="w-12 text-center font-mono text-micro tabular-nums text-muted">{Math.round(view.k * 100)}%</span>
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

const MAP_W = 168;

/**
 * The whole drawing, small, with a frame round the part in view. Pointer-only: clicking moves the view there. The
 * zoom buttons and Fit to view do the same job from the keyboard.
 */
function Minimap({
  width,
  height,
  seen,
  onCentre,
  children,
}: {
  width: number;
  height: number;
  seen: { x: number; y: number; w: number; h: number };
  onCentre: (x: number, y: number) => void;
  children: ReactNode;
}) {
  const mapH = Math.max(48, Math.min(120, (MAP_W * height) / Math.max(1, width)));
  const pad = Math.max(width, height) * 0.04;
  const vb = { x: -pad, y: -pad, w: width + 2 * pad, h: height + 2 * pad };
  const pick = (ev: React.PointerEvent<SVGSVGElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    const scale = Math.max(vb.w / r.width, vb.h / r.height);
    // the drawing is centred in the map (xMidYMid meet)
    const ox = (r.width - vb.w / scale) / 2;
    const oy = (r.height - vb.h / scale) / 2;
    onCentre(vb.x + (ev.clientX - r.left - ox) * scale, vb.y + (ev.clientY - r.top - oy) * scale);
  };
  return (
    <div aria-hidden className="absolute right-3 top-3 rounded-control border border-line-strong bg-surface/90 p-1.5 shadow-pop backdrop-blur-sm">
      <svg
        width={MAP_W}
        height={mapH}
        viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
        className="block cursor-pointer"
        onPointerDown={(ev) => {
          ev.stopPropagation();
          pick(ev);
        }}
      >
        {children}
        <rect x={seen.x} y={seen.y} width={seen.w} height={seen.h} fill="var(--color-accent)" fillOpacity={0.08} stroke="var(--color-accent)" strokeWidth={Math.max(width, height) / 160} rx={4} />
      </svg>
    </div>
  );
}
