import { SENTIMENTS, type Sentiment } from "../../shared/domain";
import { SENTIMENT_META } from "../lib/sentiment";

/** Coloured disc with a glyph: identity never relies on colour alone. */
export function SentimentGlyph({
  sentiment,
  size = "md",
}: {
  sentiment: Sentiment;
  size?: "sm" | "md";
}) {
  const meta = SENTIMENT_META[sentiment];
  const dims = size === "sm" ? "size-4 text-[11px]" : "size-5 text-sm";
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-bold leading-none text-white ${meta.dot} ${dims}`}
    >
      {meta.glyph}
    </span>
  );
}

export function SentimentLegend({ className = "" }: { className?: string }) {
  return (
    <ul
      className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-2 ${className}`}
      aria-label="Legend"
    >
      {SENTIMENTS.map((s) => (
        <li key={s} className="flex items-center gap-1.5">
          <SentimentGlyph sentiment={s} size="sm" />
          {SENTIMENT_META[s].label}
        </li>
      ))}
    </ul>
  );
}

interface PickerProps {
  value: Sentiment;
  onChange: (value: Sentiment) => void;
  name?: string;
}

/** Three-way segmented control (a radio group, so arrow keys work). */
export function SentimentPicker({ value, onChange, name = "sentiment" }: PickerProps) {
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">How was it?</legend>
      <div className="grid grid-cols-3 gap-2">
        {SENTIMENTS.map((s) => {
          const meta = SENTIMENT_META[s];
          const checked = value === s;
          return (
            <label
              key={s}
              className={`flex cursor-pointer items-center justify-center gap-2 rounded-lg border-2 px-2 py-2 text-sm font-medium transition has-focus-visible:outline-2 has-focus-visible:outline-focus ${
                checked ? `${meta.border} ${meta.tint}` : "border-line hover:border-line-strong"
              }`}
            >
              <input
                type="radio"
                name={name}
                value={s}
                checked={checked}
                onChange={() => onChange(s)}
                className="sr-only"
              />
              <SentimentGlyph sentiment={s} size="sm" />
              {meta.label}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
