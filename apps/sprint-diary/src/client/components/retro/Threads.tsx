import type { PersonDto } from "../../../shared/api-types";
import type { RoughPatch, Thread } from "../../../shared/insights";
import { formatDayLong, formatSpan } from "../../lib/format";
import { SENTIMENT_META } from "../../lib/sentiment";
import { SentimentGlyph } from "../Sentiment";

/** Chains of linked entries: ready-made cause-and-effect discussion topics. */
export function Threads({ threads, people }: { threads: Thread[]; people: readonly PersonDto[] }) {
  const names = new Map(people.map((p) => [p.id, p.name]));
  const linked = (a: string | undefined, b: string) =>
    threads.some((t) => t.links.some((l) => l.fromEntryId === a && l.toEntryId === b));
  if (threads.length === 0) {
    return (
      <p className="text-sm text-ink-3">
        No arrows yet. Linking entries (“this led to that”) turns them into threads you can discuss
        here.
      </p>
    );
  }
  return (
    <ol className="flex flex-col gap-3">
      {threads.map((thread, i) => (
        <li
          key={thread.links[0]?.id ?? i}
          className="rounded-2xl border border-line bg-surface-1 p-3"
        >
          <div className="mb-2 text-xs font-medium text-ink-3">
            Thread {i + 1} · {thread.entries.length} entries · {thread.links.length}{" "}
            {thread.links.length === 1 ? "arrow" : "arrows"}
          </div>
          <ol className="flex flex-wrap items-stretch gap-2">
            {thread.entries.map((entry, j) => {
              const meta = SENTIMENT_META[entry.sentiment];
              return (
                <li key={entry.id} className="flex items-center gap-2">
                  {j > 0 ? (
                    // "→" only where an arrow really joins the two; otherwise
                    // they are connected elsewhere in the thread.
                    <span className="w-3 text-center text-ink-3" aria-hidden="true">
                      {linked(thread.entries[j - 1]?.id, entry.id) ? "→" : "·"}
                    </span>
                  ) : null}
                  <div
                    className={`max-w-64 rounded-lg border-l-4 px-2.5 py-1.5 text-sm ${meta.border} ${meta.tint}`}
                  >
                    <div className="flex items-start gap-1.5">
                      <SentimentGlyph sentiment={entry.sentiment} size="sm" />
                      <span className="line-clamp-3">{entry.text}</span>
                    </div>
                    <div className="mt-1 text-xs text-ink-3">
                      {names.get(entry.authorId) ?? "Someone"} · {formatDayLong(entry.startDate)}
                    </div>
                  </div>
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}

export function RoughPatches({ patches }: { patches: RoughPatch[] }) {
  if (patches.length === 0) {
    return <p className="text-sm text-ink-3">No one had two or more rough days in a row. 🎉</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {patches.map((p) => (
        <li
          key={`${p.person.id}-${p.startDate}`}
          className="flex items-center gap-3 rounded-lg border border-line bg-surface-1 px-3 py-2 text-sm"
        >
          <SentimentGlyph sentiment="bad" size="sm" />
          <span>
            <strong className="font-medium">{p.person.name}</strong> · {p.days} days in a row ·{" "}
            <span className="text-ink-2">{formatSpan(p.startDate, p.endDate)}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
