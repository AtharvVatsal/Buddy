import { createElement } from "react";
import type { ArchitectureDiagram } from "@buddy/shared";
import { ArchitectureCanvas } from "./ArchitectureCanvas";
import type { ArchitectureLayout } from "./layout";

/** Largest side of an exported PNG; browsers refuse bigger canvases. */
const MAX_PNG_SIDE = 16_000;
const PNG_SCALE = 2;

/** A file name made from the project's name: letters, digits and dashes only. */
export const exportName = (project: string, ext: string) => `${project.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "project"}-architecture.${ext}`;

/**
 * The diagram as a standalone SVG document: drawn fresh (no zoom, nothing selected), with the theme's colours and
 * fonts written in, since a file opened elsewhere can't see the app's stylesheet.
 */
export async function standaloneSvg(diagram: Pick<ArchitectureDiagram, "groups" | "nodes" | "edges">, layout: ArchitectureLayout): Promise<string> {
  const { renderToStaticMarkup } = await import("react-dom/server");
  const inner = renderToStaticMarkup(createElement(ArchitectureCanvas, { diagram, layout, selected: null, onSelect: () => undefined, interactive: false }));
  const css = getComputedStyle(document.documentElement);
  const resolved = inner.replace(/var\((--[a-z0-9-]+)\)/g, (whole, name: string) => css.getPropertyValue(name).trim().replace(/"/g, "'") || whole);
  const font = (css.getPropertyValue("--font-sans").trim() || "system-ui, sans-serif").replace(/"/g, "'");
  const background = css.getPropertyValue("--color-canvas").trim() || "#0a0f1f";
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${layout.width}" height="${layout.height}" viewBox="0 0 ${layout.width} ${layout.height}" font-family="${font}">`,
    `<rect width="100%" height="100%" fill="${background}"/>`,
    resolved,
    "</svg>",
  ].join("");
}

export function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  // give the browser a moment to start the download before the address goes away
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The SVG drawn onto a canvas at twice its size (less for very large diagrams), as a PNG. */
export async function svgToPng(svg: string, width: number, height: number): Promise<Blob> {
  const scale = Math.min(PNG_SCALE, MAX_PNG_SIDE / Math.max(width, height));
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("The diagram couldn't be drawn as an image."));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("This browser can't draw the image.");
    ctx.scale(scale, scale);
    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("The image couldn't be made."))), "image/png"));
  } finally {
    URL.revokeObjectURL(url);
  }
}
