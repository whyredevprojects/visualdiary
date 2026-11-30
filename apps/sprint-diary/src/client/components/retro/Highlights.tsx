import type { EntryDto, PersonDto } from "../../../shared/api-types";
import { SENTIMENTS } from "../../../shared/domain";
import { formatSpan } from "../../lib/format";
import { SENTIMENT_META } from "../../lib/sentiment";
import { SentimentGlyph } from "../Sentiment";

const HEADINGS = { good: "Went well", neutral: "Worth noting", bad: "Didn't go well" } as const;

/** The classic three retro columns, filled from the diary. */
export function Highlights({
  entries,
  people,
}: {
  entries: readonly EntryDto[];
  people: readonly PersonDto[];
}) {
  const names = new Map(people.map((p) => [p.id, p.name]));
  const sorted = [...entries].sort(
    (a, b) => a.startDate.localeCompare(b.startDate) || a.createdAt - b.createdAt,
  );
  return (
    <div className="grid gap-4 md:grid-cols-3">
      {SENTIMENTS.map((s) => {
        const items = sorted.filter((e) => e.sentiment === s);
        return (
          <section key={s} className="flex flex-col gap-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold">
              <SentimentGlyph sentiment={s} size="sm" />
              {HEADINGS[s]} <span className="font-normal text-ink-3">({items.length})</span>
            </h3>
            {items.length === 0 ? (
              <p className="text-sm text-ink-3">Nothing here.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {items.map((e) => (
                  <li
                    key={e.id}
                    className={`rounded-lg border-l-4 px-3 py-2 text-sm ${SENTIMENT_META[s].border} ${SENTIMENT_META[s].tint}`}
                  >
                    <p className="whitespace-pre-wrap">{e.text}</p>
                    <p className="mt-1 text-xs text-ink-3">
                      {names.get(e.authorId) ?? "Someone"} · {formatSpan(e.startDate, e.endDate)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
