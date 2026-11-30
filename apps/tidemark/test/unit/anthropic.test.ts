/**
 * Drives the real @anthropic-ai/sdk client against a fake fetch, so the
 * wire request and the error mapping are checked without calling the API.
 */

import { describe, expect, it } from "vitest";
import { anthropicModel, FALLBACK_BETA } from "../../src/worker/coach/anthropic";
import { MODELS } from "../../src/worker/coach/models";
import { PERSONA_AND_TASK } from "../../src/worker/coach/persona";
import { CoachProviderError, type ProviderErrorKind } from "../../src/worker/coach/provider";
import { LOOSE, STRICT } from "../../src/worker/coach/schemas";
import { FIXTURE_1_EVENING } from "../fixtures/coach";

interface Captured {
  url: string;
  headers: Headers;
  body: Record<string, unknown>;
}

function fakeFetch(respond: () => Response | Promise<Response>, captured: Captured[] = []) {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init);
    captured.push({
      url: req.url,
      headers: req.headers,
      body: JSON.parse(await req.text()) as Record<string, unknown>,
    });
    return respond();
  }) as typeof fetch;
}

const message = (overrides: Record<string, unknown> = {}) =>
  Response.json({
    id: "msg_1",
    type: "message",
    role: "assistant",
    model: MODELS.opus,
    content: [{ type: "text", text: JSON.stringify(FIXTURE_1_EVENING) }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 1200, output_tokens: 300, cache_read_input_tokens: 0 },
    ...overrides,
  });

const apiError = (
  status: number,
  type: string,
  msg: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) =>
  Response.json(
    { type: "error", error: { type, message: msg, ...extra } },
    { status, headers: { "request-id": "req_1", ...headers } },
  );

const request = (model: string = MODELS.opus) => ({
  system: PERSONA_AND_TASK.evening,
  user: "<today>2026-11-10 (Tuesday)</today>",
  schema: LOOSE.evening,
  wireSchema: STRICT.evening,
  maxTokens: 1500,
  effort: "low" as const,
  model,
  timeoutMs: 5000,
});

async function kindOf(res: () => Response | Promise<Response>): Promise<ProviderErrorKind> {
  const model = anthropicModel("sk-ant-test-key", { fetch: fakeFetch(res) });
  try {
    await model.generate(request());
  } catch (e) {
    if (e instanceof CoachProviderError) return e.kind;
    throw e;
  }
  throw new Error("expected a failure");
}

describe("Anthropic adapter: request shape", () => {
  it("sends structured output, effort and server-side fallbacks on Opus", async () => {
    const captured: Captured[] = [];
    const model = anthropicModel("sk-ant-test-key", {
      fetch: fakeFetch(() => message(), captured),
    });
    const res = await model.generate(request());
    expect(res.data).toEqual(FIXTURE_1_EVENING);
    expect(res.usage).toEqual({ inputTokens: 1200, outputTokens: 300, cachedInputTokens: 0 });
    expect(res.model).toBe(MODELS.opus);

    const [call] = captured;
    expect(call?.url).toBe("https://api.anthropic.com/v1/messages");
    // SDK v1.14 sends `apiKey` as a bearer token (documented on ClientOptions.apiKey).
    expect(call?.headers.get("authorization")).toBe("Bearer sk-ant-test-key");
    expect(call?.headers.get("x-stainless-retry-count")).toBe("0");
    expect(call?.headers.get("anthropic-beta")).toContain(FALLBACK_BETA);
    const body = call?.body ?? {};
    expect(body.model).toBe(MODELS.opus);
    expect(body.max_tokens).toBe(1500);
    expect(body.fallbacks).toBe("default");
    expect(body).not.toHaveProperty("thinking");
    expect(body).not.toHaveProperty("temperature");
    expect(body).not.toHaveProperty("betas");
    expect(body.system).toEqual(PERSONA_AND_TASK.evening.map((text) => ({ type: "text", text })));
    expect(body.messages).toEqual([{ role: "user", content: request().user }]);
    const config = body.output_config as {
      effort: string;
      format: { type: string; schema: Record<string, unknown> };
    };
    expect(config.effort).toBe("low");
    expect(config.format.type).toBe("json_schema");
    // Length limits travel as descriptions, not as maxLength (unsupported by constrained decoding).
    const schemaText = JSON.stringify(config.format.schema);
    expect(schemaText).not.toContain('"maxLength"');
    expect(schemaText).toContain("maxLength: 320");
    expect(config.format.schema.additionalProperties).toBe(false);
  });

  it("sends no fallbacks on Haiku, which has none", async () => {
    const captured: Captured[] = [];
    const model = anthropicModel("sk-ant-test-key", {
      fetch: fakeFetch(() => message({ model: MODELS.haiku }), captured),
    });
    await model.generate(request(MODELS.haiku));
    expect(captured[0]?.body).not.toHaveProperty("fallbacks");
    expect(captured[0]?.headers.get("anthropic-beta") ?? "").not.toContain(FALLBACK_BETA);
  });

  it("checks a key with one tiny Haiku call", async () => {
    const captured: Captured[] = [];
    const model = anthropicModel("sk-ant-test-key", {
      fetch: fakeFetch(
        () =>
          message({
            model: MODELS.haiku,
            content: [{ type: "text", text: "OK" }],
            stop_reason: "max_tokens",
          }),
        captured,
      ),
    });
    await model.checkKey();
    expect(captured[0]?.body).toMatchObject({
      model: MODELS.haiku,
      max_tokens: 16,
      messages: [{ role: "user", content: "Reply with the single word OK." }],
    });
    expect(captured[0]?.body).not.toHaveProperty("system");
  });
});

describe("Anthropic adapter: stop reasons", () => {
  it("checks stop_reason before reading content", async () => {
    expect(
      await kindOf(() =>
        message({ stop_reason: "refusal", content: [{ type: "text", text: '{"refl' }] }),
      ),
    ).toBe("refused");
    expect(
      await kindOf(() =>
        message({ stop_reason: "max_tokens", content: [{ type: "text", text: '{"refl' }] }),
      ),
    ).toBe("truncated");
  });

  it("reports unparseable or schema-invalid output as malformed", async () => {
    expect(await kindOf(() => message({ content: [{ type: "text", text: "not json" }] }))).toBe(
      "malformed",
    );
    expect(
      await kindOf(() => message({ content: [{ type: "text", text: '{"reflection": 1}' }] })),
    ).toBe("malformed");
  });

  it("carries the billed usage on unusable replies", async () => {
    for (const reply of [
      message({ stop_reason: "refusal" }),
      message({ stop_reason: "max_tokens" }),
      message({ content: [{ type: "text", text: "not json" }] }),
    ]) {
      const model = anthropicModel("sk-ant-test-key", { fetch: fakeFetch(() => reply) });
      const error = await model.generate(request()).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(CoachProviderError);
      expect((error as CoachProviderError).usage).toEqual({
        inputTokens: 1200,
        outputTokens: 300,
        cachedInputTokens: 0,
      });
    }
  });
});

describe("Anthropic adapter: error mapping (§7.5)", () => {
  it.each([
    [401, "authentication_error", "invalid x-api-key", {}, "invalid_key"],
    [403, "permission_error", "not allowed", {}, "no_access"],
    [402, "billing_error", "billing", {}, "no_credit"],
    [
      400,
      "invalid_request_error",
      "Your credit balance is too low to access the Anthropic API.",
      {},
      "no_credit",
    ],
    [400, "invalid_request_error", "messages: field required", {}, "bad_request"],
    [404, "not_found_error", "model: claude-opus-5-5", {}, "model_missing"],
    [
      429,
      "rate_limit_error",
      "spend",
      { details: { error_code: "enforced_spend_limit_reached" } },
      "spend_cap",
    ],
    [500, "api_error", "internal", {}, "provider_down"],
    [529, "overloaded_error", "overloaded", {}, "provider_down"],
  ] as const)("%i %s → %s", async (status, type, msg, extra, kind) => {
    expect(await kindOf(() => apiError(status, type, msg, extra))).toBe(kind);
  });

  it("keeps retry-after on a rate limit", async () => {
    const model = anthropicModel("sk-ant-test-key", {
      fetch: fakeFetch(() =>
        apiError(429, "rate_limit_error", "slow down", {}, { "retry-after": "3" }),
      ),
    });
    const err = await model.generate(request()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CoachProviderError);
    expect((err as CoachProviderError).kind).toBe("rate_limited");
    expect((err as CoachProviderError).retryAfterMs).toBe(3000);
  });

  it("maps network failures to timeout and never leaks the key", async () => {
    const model = anthropicModel("sk-ant-secret-value", {
      fetch: (async () => {
        throw new TypeError("network down");
      }) as typeof fetch,
    });
    const err = await model.generate(request()).catch((e: unknown) => e);
    expect((err as CoachProviderError).kind).toBe("timeout");
    expect(String((err as Error).message)).not.toContain("sk-ant-secret-value");
  });
});
