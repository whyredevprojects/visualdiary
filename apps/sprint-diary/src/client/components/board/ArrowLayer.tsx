import { useLayoutEffect, useRef, useState } from "react";
import type { LinkDto } from "../../../shared/api-types";
import { arrowPath, type Box, type Point, previewPath } from "./geometry";

interface ArrowLayerProps {
  links: readonly LinkDto[];
  /** Changes whenever card positions may have changed. */
  layoutKey: string;
  /** Links touching the hovered entry; others are dimmed when non-empty. */
  highlighted: ReadonlySet<string>;
  /** Link-mode rubber band: from this entry to the pointer. */
  pending?: { fromEntryId: string; pointer: Point | null } | undefined;
}

function measure(canvas: HTMLElement): Map<string, Box> {
  const origin = canvas.getBoundingClientRect();
  const boxes = new Map<string, Box>();
  for (const el of canvas.querySelectorAll<HTMLElement>("[data-entry-id]")) {
    const r = el.getBoundingClientRect();
    boxes.set(el.dataset.entryId ?? "", {
      left: r.left - origin.left,
      top: r.top - origin.top,
      right: r.right - origin.left,
      bottom: r.bottom - origin.top,
    });
  }
  return boxes;
}

/**
 * SVG overlay that draws arrows between entry cards. Card positions come
 * from the DOM (CSS grid does the layout), re-measured whenever the data
 * changes or anything resizes.
 */
export function ArrowLayer({ links, layoutKey, highlighted, pending }: ArrowLayerProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [boxes, setBoxes] = useState<Map<string, Box>>(new Map());

  // biome-ignore lint/correctness/useExhaustiveDependencies: layoutKey is the re-measure trigger.
  useLayoutEffect(() => {
    // Measure against our own parent (the board canvas). A ref to the
    // canvas passed from the parent would still be null here: children's
    // layout effects run before the parent's refs are attached.
    const canvas = svgRef.current?.parentElement;
    if (!canvas) return;
    const update = () => setBoxes(measure(canvas));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(canvas);
    for (const el of canvas.querySelectorAll("[data-entry-id]")) observer.observe(el);
    return () => observer.disconnect();
  }, [layoutKey]);

  const dimOthers = highlighted.size > 0;
  const pendingFrom = pending ? boxes.get(pending.fromEntryId) : undefined;

  return (
    <svg
      ref={svgRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-20 size-full overflow-visible text-ink-2"
    >
      <defs>
        <marker
          id="vd-arrowhead"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto"
        >
          <path d="M 0 1 L 9 5 L 0 9 z" fill="currentColor" />
        </marker>
      </defs>
      {links.map((link) => {
        const from = boxes.get(link.fromEntryId);
        const to = boxes.get(link.toEntryId);
        if (!from || !to) return null;
        const active = highlighted.has(link.id);
        return (
          <path
            key={link.id}
            d={arrowPath(from, to)}
            fill="none"
            stroke="currentColor"
            strokeWidth={active ? 2.25 : 1.6}
            strokeLinecap="round"
            markerEnd="url(#vd-arrowhead)"
            className={`transition-opacity ${active ? "text-ink" : ""}`}
            opacity={dimOthers && !active ? 0.15 : active ? 1 : 0.7}
          />
        );
      })}
      {pendingFrom && pending?.pointer ? (
        <path
          d={previewPath(pendingFrom, pending.pointer)}
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeDasharray="5 4"
          markerEnd="url(#vd-arrowhead)"
          className="text-ink"
        />
      ) : null}
    </svg>
  );
}
