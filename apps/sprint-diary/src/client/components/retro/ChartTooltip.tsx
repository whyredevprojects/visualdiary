import { type ReactNode, type RefObject, useCallback, useState } from "react";

export interface TooltipState {
  x: number;
  y: number;
  content: ReactNode;
}

/**
 * Hover tooltip positioned inside a `relative` chart container. Returns
 * handlers to spread onto each mark plus the element to render.
 */
export function useChartTooltip(containerRef: RefObject<HTMLElement | null>) {
  const [tip, setTip] = useState<TooltipState | null>(null);

  const show = useCallback(
    (target: Element, content: ReactNode) => {
      const container = containerRef.current;
      if (!container) return;
      const c = container.getBoundingClientRect();
      const r = target.getBoundingClientRect();
      setTip({ x: r.left + r.width / 2 - c.left, y: r.top - c.top, content });
    },
    [containerRef],
  );

  const bind = (content: ReactNode) => ({
    onPointerEnter: (e: React.PointerEvent) => show(e.currentTarget, content),
    onFocus: (e: React.FocusEvent) => show(e.currentTarget, content),
    onPointerLeave: () => setTip(null),
    onBlur: () => setTip(null),
  });

  const element = tip ? (
    <div
      role="tooltip"
      className="pointer-events-none absolute z-50 w-max max-w-56 -translate-x-1/2 -translate-y-full rounded-lg border border-line bg-surface-1 px-3 py-2 text-xs text-ink shadow-lg"
      style={{ left: tip.x, top: tip.y - 8 }}
    >
      {tip.content}
    </div>
  ) : null;

  return { bind, element };
}
