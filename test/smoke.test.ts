import { describe, expect, it } from "vitest";
import type { MeDto } from "../src/shared/api-types";
import { signUp, TestClient } from "./helpers";

describe("smoke", () => {
  it("signs up and reads /api/me", async () => {
    const alice = await signUp("Alice");
    const me = await alice.json<MeDto>("GET", "/api/me");
    expect(me.user.name).toBe("Alice");
    expect(me.teams).toEqual([]);
  });

  it("rejects anonymous requests", async () => {
    const res = await new TestClient().request("GET", "/api/me");
    expect(res.status).toBe(401);
  });
});
