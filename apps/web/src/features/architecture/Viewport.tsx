import { Expand, Maximize, Minus, Plus, Scan } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/cn";
import { READABLE } from "./layout";

const MIN = 0.2;
const MAX = 3;
const STEP = 1.2;

export interface View {
  x: number;
  y: number;
  k: number;
}

/** The parts of the box that panels and controls cover, in the box's pixels: the drawing is fitted inside the rest. */
export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Room kept free along the bottom for the legend and the zoom controls when nothing else is measured. */
export const OVERLAY_ROOM = 72;
const EDGE = 12;
export const NO_PANELS: Insets = { top: EDGE, right: EDGE, bottom: OVERLAY_ROOM, left: EDGE };

const clamp = (k: number) => Math.min(MAX, Math.max(MIN, k));

/**
 * Parts of the drawing that take their own clicks (components, and the hit lines over arrows). A press on one doesn't
 * start a drag: a drag captures the pointer, and the browser would then give the click to the background instead.
 */
const OWN_POINTER = "[data-node], [data-hit]";

/**
 * The view that shows the drawing inside the free part of the box, never enlarged past its real size. With `readable`,
 * it is never shrunk below the scale at which its text reads at 12px either: a drawing too tall for that is fitted
 * across and shown from its top, one too wide from its top left, and the rest is a pan away.
 */
export function fitView(boxW: number, boxH: number, width: number, height: number, insets: Insets = NO_PANELS, { readable = false }: { readable?: boolean } = {}): View {
  if (!boxW || !boxH) return { x: 0, y: 0, k: 1 };
  const fw = Math.max(1, boxW - insets.left - insets.right);
  const fh = Math.max(1, boxH - insets.top - insets.bottom);
  const k = clamp(Math.min(1, fw / width, fh / height));
  if (!readable || k >= READABLE) return { k, x: insets.left + (fw - width * k) / 2, y: insets.top + (fh - height * k) / 2 };
  const across = Math.min(1, fw / width);
  const r = across >= READABLE ? across : READABLE;
  return { k: r, x: insets.left + Math.max(0, (fw - width * r) / 2), y: insets.top };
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
  /** Rendered in the bottom-left corner of the free area, over the drawing. */
  legend?: ReactNode;
  /** Drawn over the drawing in the box's own pixels, placed with `toScreen` (a tooltip). */
  overlay?: (toScreen: ToScreen, boxWidth: number) => ReactNode;
  /** A part of the drawing to bring into view, at reading size at least; a new `key` moves there again. */
  focus?: { x: number; y: number; width: number; height: number; key: number } | null;
  /** A simplified copy of the drawing, in its own coordinates, for the map shown while it doesn't all fit. */
  minimap?: ReactNode;
  /** What panels over the box cover; the drawing is fitted, and the controls placed, inside the rest. */
  insets?: Insets;
  /** A new value fits the view to the drawing again, moving there smoothly: a different subject (a selection). */
  fitKey?: string;
  /** Fit so that text stays readable (see `fitView`), rather than showing everything however small. */
  readable?: boolean;
}

const reducedMotion = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * A pannable, zoomable view of an SVG drawing. Drag the background to move; zoom with the buttons, or with Ctrl/⌘ and
 * the wheel (a plain wheel keeps scrolling the page). Opens fitted to its free space, never enlarged past its real size.
 */
export function Viewport({ width, height, label, onBackground, onFullScreen, className, children, legend, overlay, focus, minimap, insets = NO_PANELS, fitKey, readable = false }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [view, setViewState] = useState<View>({ x: 0, y: 0, k: 1 });
  const [size, setSize] = useState({ w: 0, h: 0 });
  const motion = useRef<number | null>(null);
  const viewRef = useRef(view);
  viewRef.current = view;

  const setView = useCallback((next: View | ((v: View) => View)) => {
    if (motion.current !== null) cancelAnimationFrame(motion.current);
    motion.current = null;
    setViewState(next);
  }, []);

  /** Moves to a view over 320ms, or at once when motion is reduced or nothing has been shown yet. */
  const glide = useCallback(
    (to: View, animate: boolean) => {
      if (!animate || reducedMotion() || typeof requestAnimationFrame === "undefined") return setView(to);
      const from = viewRef.current;
      const t0 = performance.now();
      if (motion.current !== null) cancelAnimationFrame(motion.current);
      const step = (t: number) => {
        const p = Math.min(1, (t - t0) / 320);
        const e = 1 - Math.pow(1 - p, 3);
        setViewState({ x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, k: from.k + (to.k - from.k) * e });
        motion.current = p < 1 ? requestAnimationFrame(step) : null;
      };
      motion.current = requestAnimationFrame(step);
    },
    [setView],
  );
  useEffect(() => () => void (motion.current !== null && cancelAnimationFrame(motion.current)), []);

  // the box's size, for the map's frame; not every environment (tests) can watch it
  useEffect(() => {
    const el = box.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const freeCentre = () => {
    const el = box.current;
    const w = el?.clientWidth ?? 0;
    const h = el?.clientHeight ?? 0;
    return { x: insets.left + (w - insets.left - insets.right) / 2, y: insets.top + (h - insets.top - insets.bottom) / 2 };
  };

  // bring a chosen part into view, centred in the free area, zooming in to at least its real size
  useEffect(() => {
    if (!focus || !box.current) return;
    const c = freeCentre();
    const k = clamp(Math.max(viewRef.current.k, 1));
    glide({ k, x: c.x - (focus.x + focus.width / 2) * k, y: c.y - (focus.y + focus.height / 2) * k }, true);
    // only a new key moves the view: a re-render with the same focus leaves the view alone
  }, [focus?.key]);

  const toScreen: ToScreen = (x, y) => ({ x: view.x + x * view.k, y: view.y + y * view.k });
  /** Centres the view on a point of the drawing (from the map). */
  const centreOn = (x: number, y: number) => {
    const c = freeCentre();
    setView((v) => ({ ...v, x: c.x - x * v.k, y: c.y - y * v.k }));
  };
  // the part of the drawing in view, in its own coordinates; the map shows only while some of it is out of view
  const seen = { x: (insets.left - view.x) / view.k, y: (insets.top - view.y) / view.k, w: (size.w - insets.left - insets.right) / view.k, h: (size.h - insets.top - insets.bottom) / view.k };
  const allInView = seen.x <= 1 && seen.y <= 1 && seen.x + seen.w >= width - 1 && seen.y + seen.h >= height - 1;
  const drag = useRef<{ x: number; y: number; vx: number; vy: number; moved: boolean } | null>(null);

  const fitTo = useCallback(
    (opts: { readable: boolean; animate: boolean }) => {
      const el = box.current;
      glide(fitView(el?.clientWidth ?? 0, el?.clientHeight ?? 0, width, height, insets, { readable: opts.readable }), opts.animate);
    },
    [width, height, insets.top, insets.right, insets.bottom, insets.left, glide],
  );
  /** The Fit button: everything at once, however small. */
  const fitAll = () => fitTo({ readable: false, animate: true });

  // the first fit happens before paint; a new subject (fitKey) moves there smoothly
  const shown = useRef(false);
  useLayoutEffect(() => {
    fitTo({ readable, animate: shown.current });
    shown.current = true;
  }, [fitKey]);
  // panels measured after the first paint (or a resized window) refit without moving the view about
  const lastSize = useRef("");
  useEffect(() => {
    const key = `${size.w}x${size.h}:${insets.top},${insets.right},${insets.bottom},${insets.left}`;
    if (lastSize.current && lastSize.current !== key) fitTo({ readable, animate: false });
    lastSize.current = key;
  }, [size.w, size.h, insets.top, insets.right, insets.bottom, insets.left]);

  /** Zooms by a factor around a point in the box (the free area's centre by default), keeping that point still. */
  const zoomBy = useCallback(
    (factor: number, at?: { x: number; y: number }) => {
      const p = at ?? freeCentre();
      setView((v) => {
        const k = clamp(v.k * factor);
        return { k, x: p.x - ((p.x - v.x) * k) / v.k, y: p.y - ((p.y - v.y) * k) / v.k };
      });
    },
    [insets.top, insets.right, insets.bottom, insets.left, setView],
  );

  const actualSize = () => {
    const el = box.current;
    const fw = (el?.clientWidth ?? 0) - insets.left - insets.right;
    const fh = (el?.clientHeight ?? 0) - insets.top - insets.bottom;
    setView({ k: 1, x: insets.left + (fw > width ? (fw - width) / 2 : 0), y: insets.top + (fh > height ? (fh - height) / 2 : 0) });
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

  const control = "grid size-[30px] place-items-center rounded-control text-muted transition-colors duration-[140ms] hover:bg-raised hover:text-fg";
  return (
    <div className={cn("canvas-grid relative overflow-hidden", className)}>
      <div
        ref={box}
        className="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
        onPointerDown={(ev) => {
          if (ev.button !== 0 || (ev.target as Element).closest(OWN_POINTER)) return;
          if (motion.current !== null) cancelAnimationFrame(motion.current);
          motion.current = null;
          drag.current = { x: ev.clientX, y: ev.clientY, vx: viewRef.current.x, vy: viewRef.current.y, moved: false };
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

      {legend ? (
        <div className="pointer-events-none absolute hidden sm:block" style={{ left: insets.left + 4, bottom: Math.max(EDGE, insets.bottom - OVERLAY_ROOM + EDGE + 4) }}>
          {legend}
        </div>
      ) : null}

      {minimap && size.w > 0 && !allInView ? (
        <div className="absolute hidden md:block" style={{ right: insets.right + 4, bottom: Math.max(EDGE, insets.bottom - OVERLAY_ROOM + EDGE + 4) + 50 }}>
          <Minimap width={width} height={height} seen={seen} onCentre={centreOn}>
            {minimap}
          </Minimap>
        </div>
      ) : null}

      <div
        role="group"
        aria-label="Zoom"
        className="absolute flex items-center gap-0.5 rounded-row bg-panel p-1 shadow-panel"
        style={{ right: insets.right + 4, bottom: Math.max(EDGE, insets.bottom - OVERLAY_ROOM + EDGE + 4) }}
      >
        <button type="button" aria-label="Zoom out" title="Zoom out" className={control} onClick={() => zoomBy(1 / STEP)}>
          <Minus className="size-4" />
        </button>
        <span className="w-11 text-center font-mono text-micro tabular-nums text-muted">{Math.round(view.k * 100)}%</span>
        <button type="button" aria-label="Zoom in" title="Zoom in" className={control} onClick={() => zoomBy(STEP)}>
          <Plus className="size-4" />
        </button>
        <span aria-hidden className="mx-0.5 h-5 w-px bg-line-strong" />
        <button type="button" aria-label="Fit to view" title="Fit everything in view" className={control} onClick={fitAll}>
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
    <div aria-hidden className="rounded-row bg-panel p-1.5 shadow-panel">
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
