import { useEffect, useState } from "react";
import type { BoardDto } from "../../../shared/api-types";
import type { IsoDate } from "../../../shared/dates";
import { SENTIMENTS, type Sentiment } from "../../../shared/domain";
import { formatDayLong } from "../../lib/format";
import { SENTIMENT_META } from "../../lib/sentiment";
import { DiaryBoard } from "../board/DiaryBoard";
import { SentimentGlyph } from "../Sentiment";
import { Button } from "../ui/Button";

const STEP_MS = 1400;

/** The whole board, read-only, with a day-by-day replay and mood filters. */
export function Replay({
  board,
  days,
  viewerId,
}: {
  board: BoardDto;
  days: readonly IsoDate[];
  viewerId: string;
}) {
  const last = days.length - 1;
  const [position, setPosition] = useState(last);
  const [playing, setPlaying] = useState(false);
  const [sentiments, setSentiments] = useState<ReadonlySet<Sentiment>>(new Set(SENTIMENTS));

  useEffect(() => {
    if (!playing) return;
    if (position >= last) {
      setPlaying(false);
      return;
    }
    const timer = window.setTimeout(() => setPosition((p) => Math.min(p + 1, last)), STEP_MS);
    return () => window.clearTimeout(timer);
  }, [playing, position, last]);

  function toggle(s: Sentiment) {
    setSentiments((current) => {
      const next = new Set(current);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next.size === 0 ? current : next;
    });
  }

  const day = days[position];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          variant="primary"
          onClick={() => {
            if (!playing && position >= last) setPosition(0);
            setPlaying((p) => !p);
          }}
        >
          {playing ? "Pause" : position >= last ? "▶ Replay sprint" : "▶ Play"}
        </Button>
        <label className="flex min-w-48 flex-1 items-center gap-3 text-sm">
          <span className="sr-only">Show the sprint up to</span>
          <input
            type="range"
            min={0}
            max={last}
            value={position}
            onChange={(e) => {
              setPlaying(false);
              setPosition(Number(e.target.value));
            }}
            className="flex-1 accent-[var(--ink)]"
          />
          <span className="w-40 text-ink-2 tabular-nums">
            {day ? `Up to ${formatDayLong(day)}` : ""}
          </span>
        </label>
        <fieldset className="flex gap-1.5">
          <legend className="sr-only">Show moods</legend>
          {SENTIMENTS.map((s) => (
            <label
              key={s}
              className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs has-focus-visible:outline-2 has-focus-visible:outline-focus ${sentiments.has(s) ? "border-line-strong bg-surface-1" : "border-transparent opacity-50"}`}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={sentiments.has(s)}
                onChange={() => toggle(s)}
              />
              <SentimentGlyph sentiment={s} size="sm" />
              {SENTIMENT_META[s].label}
            </label>
          ))}
        </fieldset>
      </div>
      <DiaryBoard
        board={board}
        viewerId={viewerId}
        mode="view"
        visibleUntil={day}
        sentiments={sentiments}
      />
    </div>
  );
}
