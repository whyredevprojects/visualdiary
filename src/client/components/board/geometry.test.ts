import { describe, expect, it } from "vitest";
import { arrowPath, type Box } from "./geometry";

const box = (left: number, top: number, width = 100, height = 40): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});

const start = (d: string) => d.split(" ").slice(1, 3).map(Number);

describe("arrowPath", () => {
  it("leaves from the right edge when the target is well to the right", () => {
    expect(start(arrowPath(box(0, 0), box(200, 0)))).toEqual([100, 20]);
  });

  it("leaves from the left edge when the target is well to the left", () => {
    expect(start(arrowPath(box(200, 0), box(0, 0)))).toEqual([200, 20]);
  });

  it("routes vertically through the shared columns when stacked", () => {
    expect(start(arrowPath(box(0, 0), box(50, 100)))).toEqual([75, 40]);
  });

  it("routes from the top when the target is above", () => {
    expect(start(arrowPath(box(0, 100), box(0, 0)))).toEqual([50, 100]);
  });

  it("hops over the top between neighbours on the same row", () => {
    const d = arrowPath(box(0, 50), box(108, 50));
    expect(start(d)).toEqual([86, 50]);
    expect(d).toContain(" 36,"); // control points rise above the boxes
  });
});
