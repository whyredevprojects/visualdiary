/**
 * Model tiers, per-touchpoint budgets and list prices: the one place to
 * change which model does what (docs/tidemark/ai-coaching.md §2.7, §2.8).
 */

import type { CoachTier, CoachTouchpoint } from "../../shared/domain";

export const MODELS = {
  opus: "claude-opus-5-5",
  sonnet: "claude-sonnet-5-5",
  haiku: "claude-haiku-5-5",
} as const;
export type ModelId = (typeof MODELS)[keyof typeof MODELS];

/** thorough (default): Opus throughout; balanced: the design doc's mix; light: Haiku throughout. */
export const TIER_MODELS: Record<CoachTier, Record<CoachTouchpoint, ModelId>> = {
  thorough: {
    morning: MODELS.opus,
    evening: MODELS.opus,
    weekly: MODELS.opus,
    monthly: MODELS.opus,
  },
  balanced: {
    morning: MODELS.haiku,
    evening: MODELS.sonnet,
    weekly: MODELS.sonnet,
    monthly: MODELS.opus,
  },
  light: {
    morning: MODELS.haiku,
    evening: MODELS.haiku,
    weekly: MODELS.haiku,
    monthly: MODELS.haiku,
  },
};

/** On a 404 for a model, the call falls back one step (§7.5). */
export const MODEL_FALLBACK: Partial<Record<string, ModelId>> = {
  [MODELS.opus]: MODELS.sonnet,
  [MODELS.sonnet]: MODELS.haiku,
};

/** Models that support the server-side refusal fallback (Haiku 5.5 rejects it). */
export const SUPPORTS_SERVER_FALLBACK: ReadonlySet<string> = new Set([MODELS.opus, MODELS.sonnet]);

/** US dollars per million tokens. */
export const PRICES: Record<ModelId, { input: number; output: number }> = {
  [MODELS.opus]: { input: 4, output: 20 },
  [MODELS.sonnet]: { input: 2, output: 10 },
  [MODELS.haiku]: { input: 0.1, output: 0.5 },
};

export type Effort = "low" | "medium" | "high";

export const TOUCHPOINTS: Record<
  CoachTouchpoint,
  { maxTokens: number; effort: Effort; timeoutMs: number }
> = {
  morning: { maxTokens: 800, effort: "low", timeoutMs: 25_000 },
  evening: { maxTokens: 1500, effort: "low", timeoutMs: 25_000 },
  weekly: { maxTokens: 4000, effort: "medium", timeoutMs: 50_000 },
  monthly: { maxTokens: 5000, effort: "medium", timeoutMs: 50_000 },
};

/** The key check on save: the cheapest possible call (§5.8). */
export const KEY_CHECK = { model: MODELS.haiku, maxTokens: 16, timeoutMs: 15_000 } as const;

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
}

/**
 * Estimated cost in millionths of a dollar: tokens × $/MTok is exactly µ$.
 * Cache reads are billed at a tenth of the input price. Unknown models
 * (a server-side fallback) are priced as Opus, the most expensive.
 */
export function estimateCostMicros(model: string, usage: Usage): number {
  const price = PRICES[model as ModelId] ?? PRICES[MODELS.opus];
  return Math.ceil(
    usage.inputTokens * price.input +
      usage.cachedInputTokens * price.input * 0.1 +
      usage.outputTokens * price.output,
  );
}
