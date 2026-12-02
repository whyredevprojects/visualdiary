/**
 * Shared chart plumbing: one active index driven by pointer and keyboard,
 * a polite readout above the plot, and a "Show as table" fallback, so no
 * value is reachable only by hovering (dataviz: tooltips enhance, never gate).
 */

import { type KeyboardEvent, type ReactNode, useState } from "react";
import { stepIndex } from "../../../shared/stats/chart";

export function useActiveIndex(count: number) {
  const [index, setIndex] = useState<number | null>(null);
  const safe = index !== null && index < count ? index : null;
  return {
    index: safe,
    set: setIndex,
    /** Spread on the focusable plot. */
    plotProps: {
      tabIndex: 0,
      onKeyDown: (e: KeyboardEvent) => {
        const next = stepIndex(e.key, safe, count);
        if (next === null) return;
        e.preventDefault();
        setIndex(next);
      },
      onPointerLeave: () => setIndex(null),
      onBlur: () => setIndex(null),
    },
  };
}

export function ChartCard({
  title,
  subtitle,
  readout,
  legend,
  table,
  children,
  id,
}: {
  title: string;
  subtitle?: ReactNode;
  /** What the active mark says; a hint when nothing is active. */
  readout?: ReactNode;
  legend?: ReactNode;
  table?: ReactNode;
  children: ReactNode;
  id: string;
}) {
  return (
    <wa-card className="sg-stats-card">
      <section className="wa-stack wa-gap-m" aria-labelledby={`${id}-title`}>
        <header className="wa-stack wa-gap-3xs">
          <h2 id={`${id}-title`} className="wa-heading-m">
            {title}
          </h2>
          {subtitle ? <p className="wa-body-s sg-quiet">{subtitle}</p> : null}
        </header>
        {legend}
        {readout !== undefined ? (
          <p className="sg-stats-readout wa-body-s" aria-live="polite">
            {readout}
          </p>
        ) : null}
        {children}
        {table ? (
          <wa-details summary="Show as table" className="sg-stats-table-details">
            {table}
          </wa-details>
        ) : null}
      </section>
    </wa-card>
  );
}

export function LegendItem({ kind, children }: { kind: string; children: ReactNode }) {
  return (
    <span className="sg-stats-legend-item">
      <span className={`sg-stats-key sg-stats-key-${kind}`} aria-hidden="true"></span>
      {children}
    </span>
  );
}
