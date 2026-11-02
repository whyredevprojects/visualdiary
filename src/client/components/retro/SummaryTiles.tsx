import type { SentimentCounts } from "../../../shared/api-types";
import { SENTIMENTS } from "../../../shared/domain";
import { percent } from "../../lib/format";
import { SENTIMENT_META } from "../../lib/sentiment";
import { SentimentGlyph } from "../Sentiment";

interface SummaryTilesProps {
  totals: SentimentCounts;
  contributors: number;
  members: number;
  threads: number;
}

export function SummaryTiles({ totals, contributors, members, threads }: SummaryTilesProps) {
  const total = totals.good + totals.neutral + totals.bad;
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Tile label="Entries" value={String(total)} />
      <div className="rounded-2xl border border-line bg-surface-1 p-4 sm:col-span-2 lg:col-span-1">
        <div className="text-xs font-medium text-ink-3">Mood split</div>
        {/* Proportion bar: a 2px surface gap separates segments. */}
        <div
          className="mt-3 flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-surface-2"
          aria-hidden="true"
        >
          {SENTIMENTS.map((s) =>
            totals[s] > 0 ? (
              <div key={s} className={SENTIMENT_META[s].dot} style={{ flexGrow: totals[s] }} />
            ) : null,
          )}
        </div>
        <ul className="mt-3 flex justify-between text-sm">
          {SENTIMENTS.map((s) => (
            <li key={s} className="flex items-center gap-1.5">
              <SentimentGlyph sentiment={s} size="sm" />
              <span className="font-semibold tabular-nums">{percent(totals[s], total)}</span>
              <span className="sr-only">{SENTIMENT_META[s].label}</span>
            </li>
          ))}
        </ul>
      </div>
      <Tile label="Contributors" value={`${contributors}`} detail={`of ${members} members`} />
      <Tile label="Threads" value={String(threads)} detail="chains of linked entries" />
    </div>
  );
}

function Tile({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div className="rounded-2xl border border-line bg-surface-1 p-4">
      <div className="text-xs font-medium text-ink-3">{label}</div>
      <div className="mt-1 text-3xl font-semibold tabular-nums tracking-tight">{value}</div>
      {detail ? <div className="text-xs text-ink-3">{detail}</div> : null}
    </div>
  );
}
