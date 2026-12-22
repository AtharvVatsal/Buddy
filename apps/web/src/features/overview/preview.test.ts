import { describe, expect, it } from "vitest";
import type { ArchitectureDiagram } from "@buddy/shared";
import { layoutArchitecture } from "@/features/architecture/layout";
import { fitPreview, groupTitle, previewLabel } from "./preview";

const node = (id: string, label: string, group: string | null = "g") => ({ id, label, kind: "component" as const, description: null, group, path: id, pathKind: "folder" as const, files: 1, packages: [], role: "part" as const, inside: null });
const diagram = (labels: string[]): Pick<ArchitectureDiagram, "groups" | "nodes" | "edges"> => ({
  groups: [{ id: "g", label: "Core", description: null }],
  nodes: labels.map((l, i) => node(`n${i}`, l)),
  edges: labels.slice(1).map((_, i) => ({ from: `n${i}`, to: `n${i + 1}`, label: null, origin: "detected" as const, addedByBuddy: false, imports: 1, evidence: [] })),
});

describe("a component's name in the Overview's small map", () => {
  it("stays one line at 13.5px on screen when it fits", () => {
    const l = previewLabel("Server", 220, 60, 0.8)!;
    expect(l.lines).toEqual(["Server"]);
    expect(l.size * 0.8).toBeCloseTo(13.5);
  });

  it("wraps onto two lines at the space nearest the middle when it doesn't", () => {
    const l = previewLabel("Project Service Layer", 220, 60, 0.7)!;
    expect(l.lines).toHaveLength(2);
    expect(l.lines.join(" ")).toBe("Project Service Layer");
    expect(l.size * 0.7).toBeGreaterThanOrEqual(12);
  });

  it("can't be drawn when even 12px on screen won't fit the box", () => {
    expect(previewLabel("Authentication", 220, 60, 0.3)).toBeNull();
  });
});

describe("fitting the small map into its box", () => {
  it("draws the map when every name reads at 12px or more", () => {
    const d = diagram(["Server", "Database"]);
    const fit = fitPreview(d, layoutArchitecture(d), 820, 440);
    expect(fit.mode).toBe("map");
    if (fit.mode === "map") {
      expect(fit.scale).toBeLessThanOrEqual(0.95);
      for (const label of fit.labels.values()) expect(label.size * fit.scale).toBeGreaterThanOrEqual(12);
    }
  });

  it("lists the components instead when the box is too small to read the drawing", () => {
    const d = diagram(["Authentication service", "Payment processing", "Notification centre", "Search indexer", "Report builder"]);
    expect(fitPreview(d, layoutArchitecture(d), 300, 200).mode).toBe("list");
  });

  it("lists them on a phone-width box whatever their names", () => {
    const d = diagram(["A", "B"]);
    expect(fitPreview(d, layoutArchitecture(d), 400, 240).mode).toBe("list");
  });
});

describe("a group's title in the small map", () => {
  it("is 13px on screen, centred in the band above the group's components", () => {
    const t = groupTitle(0.5)!;
    expect(t.size * 0.5).toBe(13);
    // the band is 42 drawing units: 21px on screen; the letters (about 0.7 of the size) sit in its middle
    expect(t.baseline).toBeCloseTo((42 + 0.7 * t.size) / 2);
    expect(t.baseline).toBeLessThan(42);
  });

  it("steps down to 12px when the band is too short for 13px", () => {
    expect(groupTitle(0.45)!.size * 0.45).toBe(12);
  });

  it("can't be drawn when even 12px won't fit the band", () => {
    expect(groupTitle(0.4)).toBeNull();
  });
});
