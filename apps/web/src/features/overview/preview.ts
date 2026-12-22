import type { ArchitectureDiagram } from "@buddy/shared";
import { GROUP_TITLE, textWidth, type ArchitectureLayout } from "@/features/architecture/layout";

/** Names are set at this size on screen, and never below MIN_PX. */
const NAME_PX = 13.5;
const MIN_PX = 12;
/** Left: the group colour mark and its gap; right: breathing room. In drawing units. */
const INSET = 28;
const LEADING = 1.15;
/** Below this width a drawing of any project is too small to read: the components are listed instead. */
const LIST_BELOW = 420;
/** The small map is never drawn larger than this: it is a preview, not the map. */
const MAX_SCALE = 0.95;
const PAD = 10;

export interface PreviewLabel {
  lines: string[];
  /** In drawing units; times the scale is the size on screen. */
  size: number;
}

/** The space nearest the middle of a name, or -1. */
function middleSpace(label: string): number {
  let best = -1;
  for (let i = 0; i < label.length; i++) if (label[i] === " " && (best < 0 || Math.abs(i - label.length / 2) < Math.abs(best - label.length / 2))) best = i;
  return best;
}

/**
 * A name as it can be read in a box `w`×`h` (drawing units) shown at `scale`: one line at 13.5px on screen, or two
 * lines, smaller if it must, down to 12px. Null when even that doesn't fit.
 */
export function previewLabel(label: string, w: number, h: number, scale: number): PreviewLabel | null {
  const room = w - INSET;
  const at = middleSpace(label);
  const two = at < 0 ? null : [label.slice(0, at), label.slice(at + 1)];
  for (let px = NAME_PX; px >= MIN_PX - 1e-9; px -= 0.5) {
    const size = px / scale;
    if (textWidth(label, size) <= room) return { lines: [label], size };
    if (two && two.every((line) => textWidth(line, size) <= room) && 2 * size * LEADING <= h - 8) return { lines: two, size };
  }
  return null;
}

/** Group titles: 13px on screen, or 12px when the band above a group's components is too short for 13. */
const TITLE_PX = [13, 12];
/** Space the title keeps from the band's edges, on screen. */
const TITLE_ROOM = 6;

/**
 * A group's title at `scale`: its size and its baseline below the group's top edge, both in drawing units, centred
 * in the band the layout leaves above the group's components. Null when even 12px won't fit the band.
 */
export function groupTitle(scale: number): { size: number; baseline: number } | null {
  const px = TITLE_PX.find((p) => p + TITLE_ROOM <= GROUP_TITLE * scale);
  if (px === undefined) return null;
  const size = px / scale;
  return { size, baseline: (GROUP_TITLE + 0.7 * size) / 2 };
}

export type PreviewFit =
  | { mode: "list" }
  | { mode: "map"; scale: number; dx: number; dy: number; labels: Map<string, PreviewLabel>; title: { size: number; baseline: number } | null };

/** Whether the small map can be drawn readably in a `W`×`H` box, and where. */
export function fitPreview(d: Pick<ArchitectureDiagram, "nodes">, layout: ArchitectureLayout, W: number, H: number): PreviewFit {
  if (W < LIST_BELOW || layout.width <= 0 || layout.height <= 0) return { mode: "list" };
  const scale = Math.min((W - PAD * 2) / layout.width, (H - PAD * 2) / layout.height, MAX_SCALE);
  const title = groupTitle(scale);
  if (layout.groups.length > 0 && !title) return { mode: "list" };
  const labels = new Map<string, PreviewLabel>();
  for (const n of d.nodes) {
    const box = layout.nodes.get(n.id);
    if (!box) continue;
    const label = previewLabel(n.label, box.width, box.height, scale);
    if (!label) return { mode: "list" };
    labels.set(n.id, label);
  }
  return { mode: "map", scale, dx: (W - layout.width * scale) / 2, dy: (H - layout.height * scale) / 2, labels, title };
}
