import type { Sentiment } from "../../shared/domain";

export interface SentimentMeta {
  label: string;
  /** Short description used in pickers and legends. */
  hint: string;
  /** Secondary encoding so colour never carries meaning alone. */
  glyph: string;
  /** Tailwind classes. Literal strings so Tailwind can see them. */
  dot: string;
  border: string;
  tint: string;
  text: string;
}

export const SENTIMENT_META: Record<Sentiment, SentimentMeta> = {
  good: {
    label: "Good",
    hint: "Went well",
    glyph: "+",
    dot: "bg-good",
    border: "border-good",
    tint: "tint-good",
    text: "text-good",
  },
  neutral: {
    label: "Neutral",
    hint: "Just happened",
    glyph: "•",
    dot: "bg-neutral",
    border: "border-neutral",
    tint: "tint-neutral",
    text: "text-neutral",
  },
  bad: {
    label: "Bad",
    hint: "Didn't go well",
    glyph: "−",
    dot: "bg-bad",
    border: "border-bad",
    tint: "tint-bad",
    text: "text-bad",
  },
};
