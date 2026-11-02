/** Pure geometry for the arrow overlay (kept separate so it is testable). */

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Below this horizontal gap, a side-to-side curve would loop back on itself. */
const MIN_SIDE_GAP = 24;
const HOP_INSET = 14;
const HOP_HEIGHT = 14;

/**
 * An S-shaped cubic Bézier between two boxes. Arrows leave the side facing
 * the target: right→left when the target is later, left→right when earlier,
 * and bottom→top (or top→bottom) when the boxes share a column.
 */
export function arrowPath(from: Box, to: Box): string {
  const fromCy = (from.top + from.bottom) / 2;
  const toCy = (to.top + to.bottom) / 2;
  const gapRight = to.left - from.right;
  const gapLeft = from.left - to.right;
  const below = to.top >= from.bottom;
  const above = to.bottom <= from.top;

  // Plenty of horizontal room: leave from the side facing the target.
  if (gapRight >= MIN_SIDE_GAP)
    return horizontal({ x: from.right, y: fromCy }, { x: to.left - 2, y: toCy });
  if (gapLeft >= MIN_SIDE_GAP)
    return horizontal({ x: from.left, y: fromCy }, { x: to.right + 2, y: toCy });

  // Neighbouring or overlapping columns: route vertically between the
  // boxes, through their shared x-range when they have one.
  if (below || above) {
    const shared = Math.min(from.right, to.right) - Math.max(from.left, to.left);
    const fromX =
      shared > 0
        ? (Math.max(from.left, to.left) + Math.min(from.right, to.right)) / 2
        : (from.left + from.right) / 2;
    const toX = shared > 0 ? fromX : (to.left + to.right) / 2;
    return below
      ? vertical({ x: fromX, y: from.bottom }, { x: toX, y: to.top - 2 })
      : vertical({ x: fromX, y: from.top }, { x: toX, y: to.bottom + 2 });
  }

  // Side by side on the same row: hop over the top from one to the other.
  const fromX = gapRight >= 0 ? from.right - HOP_INSET : from.left + HOP_INSET;
  const toX = gapRight >= 0 ? to.left + HOP_INSET : to.right - HOP_INSET;
  const peak = Math.min(from.top, to.top) - HOP_HEIGHT;
  return `M ${fromX} ${from.top} C ${fromX} ${peak}, ${toX} ${peak}, ${toX} ${to.top - 2}`;
}

function horizontal(a: Point, b: Point): string {
  const dx = Math.max(28, Math.abs(b.x - a.x) / 2) * Math.sign(b.x - a.x || 1);
  return `M ${a.x} ${a.y} C ${a.x + dx} ${a.y}, ${b.x - dx} ${b.y}, ${b.x} ${b.y}`;
}

function vertical(a: Point, b: Point): string {
  const dy = Math.max(16, Math.abs(b.y - a.y) / 2) * Math.sign(b.y - a.y || 1);
  return `M ${a.x} ${a.y} C ${a.x} ${a.y + dy}, ${b.x} ${b.y - dy}, ${b.x} ${b.y}`;
}

/** Straight line from a box's nearest edge midpoint to a point (link preview). */
export function previewPath(from: Box, to: Point): string {
  const cx = (from.left + from.right) / 2;
  const cy = (from.top + from.bottom) / 2;
  const x = to.x >= cx ? from.right : from.left;
  return `M ${x} ${cy} L ${to.x} ${to.y}`;
}
