/**
 * "Running balance": one neutral line over a zero baseline; the area above
 * zero is tinted brand-quiet, the area below is hatched grey, so position
 * says ahead or behind and colour only reinforces it (theming.md §3.6).
 * A crosshair snaps to the nearest point.
 */

import { useEffect, useRef, useState } from "react";
import type { StatsDto } from "../../../shared/api/stats";
import { describeBalance } from "../../../shared/domain";
import { signedScale } from "../../../shared/stats/chart";
import { spanLabel, weekdayDateLabel } from "../../../shared/stats/ranges";
import { ChartCard, useActiveIndex } from "./ChartFrame";

/** The element's content width, kept current. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, width };
}

const HEIGHT = 160;
const PAD_Y = 8;
const PAD_X = 6;

export function BalanceChart({ data }: { data: StatsDto }) {
  const points = data.balanceLine;
  const { ref, width } = useWidth<HTMLDivElement>();
  const active = useActiveIndex(points.length);
  const byWeek = data.granularity === "week";
  const index = new Map(data.buckets.map((b, i) => [b.key, i]));
  const slots = Math.max(1, data.buckets.length - 1);
  const { minMs, maxMs } = signedScale(points.map((p) => p.balanceMs));
  const x = (key: string) => PAD_X + ((index.get(key) ?? 0) / slots) * (width - 2 * PAD_X);
  const y = (ms: number) => PAD_Y + ((maxMs - ms) / (maxMs - minMs || 1)) * (HEIGHT - 2 * PAD_Y);
  const zero = y(0);
  const line = points.map((p) => `${x(p.key)},${y(p.balanceMs)}`).join(" ");
  const first = points[0];
  const last = points[points.length - 1];
  const area = first && last ? `${x(first.key)},${zero} ${line} ${x(last.key)},${zero}` : "";
  const current = active.index !== null ? points[active.index] : undefined;
  const name = (key: string) => {
    const b = data.buckets[index.get(key) ?? 0];
    return byWeek && b ? `Week of ${spanLabel(b.from, b.to)}` : weekdayDateLabel(key);
  };

  const pickNearest = (clientX: number, el: Element) => {
    if (points.length === 0) return;
    const left = el.getBoundingClientRect().left;
    let best = 0;
    let bestD = Number.POSITIVE_INFINITY;
    points.forEach((p, i) => {
      const d = Math.abs(x(p.key) - (clientX - left));
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    });
    active.set(best);
  };

  return (
    <ChartCard
      id="sg-stats-balance"
      title="Running balance"
      subtitle={last ? `Ends ${describeBalance(last.balanceMs)}.` : undefined}
      readout={
        current
          ? `${name(current.key)}: ${describeBalance(current.balanceMs)}`
          : "Point at the line, or focus the chart and use the arrow keys."
      }
      table={
        <table className="sg-stats-table wa-body-s">
          <thead>
            <tr>
              <th scope="col">{byWeek ? "Week" : "Day"}</th>
              <th scope="col">Balance</th>
            </tr>
          </thead>
          <tbody>
            {points.map((p) => (
              <tr key={p.key}>
                <th scope="row">{name(p.key)}</th>
                <td>{describeBalance(p.balanceMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      }
    >
      {/* biome-ignore lint/a11y/useSemanticElements: a focusable chart region read with the arrow keys, not a form group */}
      <div
        ref={ref}
        className="sg-stats-line"
        role="group"
        aria-label={`Running balance for ${data.label}. Use the arrow keys to read each point.`}
        {...active.plotProps}
        onPointerMove={(e) => pickNearest(e.clientX, e.currentTarget)}
        onPointerDown={(e) => pickNearest(e.clientX, e.currentTarget)}
      >
        {width > 0 ? (
          <svg width={width} height={HEIGHT} viewBox={`0 0 ${width} ${HEIGHT}`} aria-hidden="true">
            <defs>
              <clipPath id="sg-stats-above">
                <rect x="0" y="0" width={width} height={zero} />
              </clipPath>
              <clipPath id="sg-stats-below">
                <rect x="0" y={zero} width={width} height={HEIGHT - zero} />
              </clipPath>
              <pattern
                id="sg-stats-hatch"
                width="6"
                height="6"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <line x1="0" y1="0" x2="0" y2="6" className="sg-stats-hatch-line" />
              </pattern>
            </defs>
            {area ? (
              <>
                <polygon
                  points={area}
                  className="sg-stats-area-above"
                  clipPath="url(#sg-stats-above)"
                />
                <polygon
                  points={area}
                  fill="url(#sg-stats-hatch)"
                  clipPath="url(#sg-stats-below)"
                />
              </>
            ) : null}
            <line x1="0" x2={width} y1={zero} y2={zero} className="sg-stats-zero" />
            {current ? (
              <line
                x1={x(current.key)}
                x2={x(current.key)}
                y1="0"
                y2={HEIGHT}
                className="sg-stats-crosshair"
              />
            ) : null}
            <polyline points={line} className="sg-stats-balance-line" />
            {points.length === 1 && first ? (
              <circle cx={x(first.key)} cy={y(first.balanceMs)} r="4" className="sg-stats-dot" />
            ) : null}
            {current ? (
              <circle
                cx={x(current.key)}
                cy={y(current.balanceMs)}
                r="4"
                className="sg-stats-dot"
              />
            ) : last ? (
              <circle cx={x(last.key)} cy={y(last.balanceMs)} r="4" className="sg-stats-dot" />
            ) : null}
          </svg>
        ) : null}
      </div>
    </ChartCard>
  );
}
