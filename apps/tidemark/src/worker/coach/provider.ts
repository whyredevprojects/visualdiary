/**
 * The provider-neutral model interface (docs/tidemark/ai-coaching.md §8).
 * The coach service only talks to this; ./anthropic.ts implements it with
 * the official SDK, and tests swap in a fake via `setCoachModelFactory`.
 */

import type { z } from "zod";
import type { Effort, Usage } from "./models";

/** Normalised provider failures (§7.5, §8). */
export type ProviderErrorKind =
  | "invalid_key"
  | "no_access"
  | "no_credit"
  | "rate_limited"
  | "spend_cap"
  | "provider_down"
  | "model_missing"
  | "bad_request"
  | "timeout"
  | "refused"
  | "truncated"
  | "malformed";

export class CoachProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    readonly retryAfterMs?: number,
    /** Set when the provider answered (and billed) but the reply was unusable. */
    readonly usage?: Usage,
  ) {
    super(`Coach provider error: ${kind}`);
    this.name = "CoachProviderError";
  }
}

export interface GenerateRequest<T> {
  /** System blocks, in order (persona, task). */
  system: readonly string[];
  /** The rendered user message. */
  user: string;
  /** Parses the reply (structure only; lengths are clamped afterwards). */
  schema: z.ZodType<T>;
  /** The schema whose JSON Schema is sent to the provider (may carry limits as hints). */
  wireSchema: z.ZodType;
  maxTokens: number;
  effort: Effort;
  model: string;
  timeoutMs: number;
}

export interface GenerateResult<T> {
  data: T;
  usage: Usage;
  /** The model that actually answered (a server-side fallback may differ). */
  model: string;
}

export interface CoachModel {
  /** Throws CoachProviderError. */
  generate<T>(request: GenerateRequest<T>): Promise<GenerateResult<T>>;
  /** Resolves when the key works; throws CoachProviderError otherwise. */
  checkKey(): Promise<Usage>;
}

export type CoachModelFactory = (apiKey: string) => CoachModel;

let factory: CoachModelFactory | null = null;

/** Tests replace the provider here; null restores the default (Anthropic). */
export function setCoachModelFactory(next: CoachModelFactory | null): void {
  factory = next;
}

export function coachModelFactory(fallback: CoachModelFactory): CoachModelFactory {
  return factory ?? fallback;
}
