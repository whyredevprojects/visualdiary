import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTeamApiStub, type TeamApiStub } from "../../testing/team-api-stub";
import { ApiError, TeamApiService } from "../services/team-api.service";
import { TURNSTILE_HEADER, TurnstileComponent } from "./turnstile";

let api: TeamApiStub;

beforeEach(() => {
  api = createTeamApiStub();
  TestBed.configureTestingModule({ providers: [{ provide: TeamApiService, useValue: api }] });
});

afterEach(() => vi.restoreAllMocks());

async function create(): Promise<TurnstileComponent> {
  const c = TestBed.runInInjectionContext(() => new TurnstileComponent());
  await vi.waitFor(() => expect(api.config).toHaveBeenCalled());
  await Promise.resolve();
  return c;
}

describe("TurnstileComponent", () => {
  it("TS-01: off when no site key is configured: never blocks, sends no header", async () => {
    api.config.mockResolvedValue({ turnstileSiteKey: null });
    const c = await create();
    await vi.waitFor(() => expect(c.siteKey()).toBeNull());
    expect(c.required()).toBe(false);
    expect(c.blocking()).toBe(false);
    expect(c.headers()).toBeUndefined();
  });

  it("TS-02: with a site key, blocks until solved, then sends the token once", async () => {
    api.config.mockResolvedValue({ turnstileSiteKey: "site-key" });
    const c = await create();
    await vi.waitFor(() => expect(c.siteKey()).toBe("site-key"));
    expect(c.blocking()).toBe(true);
    c.token.set("solved");
    expect(c.blocking()).toBe(false);
    expect(c.headers()).toEqual({ [TURNSTILE_HEADER]: "solved" });
    c.reset();
    expect(c.blocking()).toBe(true);
  });

  it("TS-03: blocks while the config is unknown or failed, and can retry", async () => {
    api.config.mockRejectedValueOnce(new ApiError(0, "network", "Offline"));
    const c = await create();
    await vi.waitFor(() => expect(c.configFailed()).toBe(true));
    expect(c.blocking()).toBe(true);
    api.config.mockResolvedValue({ turnstileSiteKey: null });
    await c.loadConfig();
    expect(c.blocking()).toBe(false);
  });
});
