import { describe, expect, it } from "vitest";
import { fitView, OVERLAY_ROOM } from "./Viewport";

describe("fitting a drawing to its view", () => {
  it("keeps the drawing clear of the legend and the zoom controls along the bottom", () => {
    const v = fitView(600, 600, 1200, 1200);
    expect(v.y + 1200 * v.k).toBeLessThanOrEqual(600 - OVERLAY_ROOM);
    expect(v.y).toBeGreaterThanOrEqual(0);
    // centred across
    expect(v.x).toBeCloseTo((600 - 1200 * v.k) / 2);
  });

  it("never enlarges a small drawing past its real size", () => {
    const v = fitView(800, 600, 200, 100);
    expect(v.k).toBe(1);
    expect(v.y + 100).toBeLessThanOrEqual(600 - OVERLAY_ROOM);
  });

  it("shows the drawing at its real size when the view has no size yet", () => {
    expect(fitView(0, 0, 500, 500)).toEqual({ x: 0, y: 0, k: 1 });
  });
});
