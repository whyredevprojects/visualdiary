import {
  createExecutionContext,
  createScheduledController,
  waitOnExecutionContext,
} from "cloudflare:test";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { PublicConfigDto } from "../src/shared/api";
import worker from "../src/worker/index";
import { rawFetch } from "./helpers";

describe("smoke", () => {
  it("serves public config with the VAPID public key derived from the JWK", async () => {
    const res = await rawFetch("/api/config");
    expect(res.status).toBe(200);
    const body = (await res.json()) as PublicConfigDto;
    expect(body.turnstileSiteKey).toBeNull();
    expect(body.vapidPublicKey).toMatch(/^B[A-Za-z0-9_-]{86}$/);
  });

  it("answers unknown API paths with a JSON 404", async () => {
    const res = await rawFetch("/api/nope");
    expect(res.status).toBe(404);
  });

  it("exports a scheduled handler that runs the nudge scheduler", async () => {
    const ctx = createExecutionContext();
    const controller = createScheduledController({
      scheduledTime: Date.now(),
      cron: "*/5 * * * *",
    });
    worker.scheduled(controller, env, ctx);
    await waitOnExecutionContext(ctx);
  });
});
