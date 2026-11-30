/**
 * The Anthropic implementation of CoachModel, using the official SDK with
 * the user's own key.
 *
 * - Structured output: the Zod schema is converted by the SDK's own helper
 *   (`betaZodOutputFormat`, which also moves length limits into
 *   descriptions, since constrained decoding ignores them) and sent as
 *   `output_config.format`. We call `create` rather than `parse` so that
 *   `stop_reason` is checked *before* the content is read: a refusal or a
 *   cut-off reply must not surface as a JSON error.
 * - No `thinking` (adaptive by default on these models), no sampling
 *   parameters, no prefill; depth via `output_config.effort`.
 * - Opus and Sonnet opt into server-side refusal fallbacks
 *   (`fallbacks: "default"`, beta `server-side-fallback-2026-07-01`, which
 *   only the beta Messages API accepts). Haiku has none.
 * - The SDK's own retries are off (`maxRetries: 0`): the coach service owns
 *   the single-retry policy.
 */

import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { KEY_CHECK, SUPPORTS_SERVER_FALLBACK, type Usage } from "./models";
import {
  type CoachModel,
  CoachProviderError,
  type GenerateRequest,
  type GenerateResult,
} from "./provider";

export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export interface AnthropicOptions {
  /** Injectable for tests (crafted API responses). */
  fetch?: typeof fetch;
  baseURL?: string;
}

function retryAfterMs(headers: Headers | undefined): number | undefined {
  const value = headers?.get("retry-after");
  if (!value) return undefined;
  const seconds = Number(value);
  return Number.isFinite(seconds) ? Math.max(0, seconds * 1000) : undefined;
}

const CREDIT_CODES = new Set(["credit_balance_too_low", "insufficient_credit"]);

/** Maps SDK errors to the normalised kinds (§7.5). Never includes the key or the body. */
export function mapAnthropicError(error: unknown): CoachProviderError {
  if (error instanceof CoachProviderError) return error;
  if (error instanceof Anthropic.APIConnectionTimeoutError)
    return new CoachProviderError("timeout");
  if (error instanceof Anthropic.APIUserAbortError) return new CoachProviderError("timeout");
  if (error instanceof Anthropic.APIConnectionError) return new CoachProviderError("timeout");
  if (error instanceof Anthropic.AuthenticationError) return new CoachProviderError("invalid_key");
  if (error instanceof Anthropic.PermissionDeniedError) return new CoachProviderError("no_access");
  if (error instanceof Anthropic.PaymentRequiredError) return new CoachProviderError("no_credit");
  if (error instanceof Anthropic.NotFoundError) return new CoachProviderError("model_missing");
  if (error instanceof Anthropic.RateLimitError) {
    // A monthly spend cap is a 429 with this error code and no retry-after.
    if (error.errorCode === "enforced_spend_limit_reached") {
      return new CoachProviderError("spend_cap");
    }
    return new CoachProviderError("rate_limited", retryAfterMs(error.headers));
  }
  if (error instanceof Anthropic.BadRequestError) {
    // §7.5: an exhausted credit balance can also arrive as a 400. The SDK
    // exposes no typed class for it, so check the code, then the message.
    if (
      (error.errorCode && CREDIT_CODES.has(error.errorCode)) ||
      /credit balance/i.test(error.apiMessage ?? "")
    ) {
      return new CoachProviderError("no_credit");
    }
    return new CoachProviderError("bad_request");
  }
  if (error instanceof Anthropic.InternalServerError)
    return new CoachProviderError("provider_down");
  if (error instanceof Anthropic.APIError) {
    return new CoachProviderError(
      typeof error.status === "number" && error.status >= 500 ? "provider_down" : "bad_request",
    );
  }
  if (
    error instanceof DOMException &&
    (error.name === "TimeoutError" || error.name === "AbortError")
  ) {
    return new CoachProviderError("timeout");
  }
  return new CoachProviderError("bad_request");
}

export function anthropicModel(apiKey: string, options: AnthropicOptions = {}): CoachModel {
  const client = new Anthropic({
    apiKey,
    maxRetries: 0,
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.baseURL ? { baseURL: options.baseURL } : {}),
  });

  return {
    async generate<T>(req: GenerateRequest<T>): Promise<GenerateResult<T>> {
      const format = betaZodOutputFormat(req.wireSchema);
      const fallback = SUPPORTS_SERVER_FALLBACK.has(req.model);
      let message: Anthropic.Beta.BetaMessage;
      try {
        message = await client.beta.messages.create(
          {
            model: req.model,
            max_tokens: req.maxTokens,
            system: req.system.map((text) => ({ type: "text" as const, text })),
            messages: [{ role: "user", content: req.user }],
            output_config: {
              effort: req.effort,
              format: { type: "json_schema", schema: format.schema },
            },
            ...(fallback ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
          },
          { timeout: req.timeoutMs, maxRetries: 0 },
        );
      } catch (error) {
        throw mapAnthropicError(error);
      }

      // Check why it stopped before reading anything. These replies are
      // billed, so their usage travels with the error.
      const usage = usageOf(message.usage);
      if (message.stop_reason === "refusal") {
        throw new CoachProviderError("refused", undefined, usage);
      }
      if (message.stop_reason === "max_tokens") {
        throw new CoachProviderError("truncated", undefined, usage);
      }

      const text = message.content
        .map((block) => (block.type === "text" ? block.text : ""))
        .join("");
      const parsed = req.schema.safeParse(safeJson(text));
      if (!parsed.success) throw new CoachProviderError("malformed", undefined, usage);
      return { data: parsed.data, usage, model: message.model };
    },

    async checkKey(): Promise<Usage> {
      try {
        // Any 200 counts, including one that stops at max_tokens (§5.8).
        const message = await client.messages.create(
          {
            model: KEY_CHECK.model,
            max_tokens: KEY_CHECK.maxTokens,
            messages: [{ role: "user", content: "Reply with the single word OK." }],
          },
          { timeout: KEY_CHECK.timeoutMs, maxRetries: 0 },
        );
        return usageOf(message.usage);
      } catch (error) {
        throw mapAnthropicError(error);
      }
    },
  };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function usageOf(usage: {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
}): Usage {
  return {
    // Cache writes are billed as (more than) input; count them as input.
    inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0),
    outputTokens: usage.output_tokens,
    cachedInputTokens: usage.cache_read_input_tokens ?? 0,
  };
}
