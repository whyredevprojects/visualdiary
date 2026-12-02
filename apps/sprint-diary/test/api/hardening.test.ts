/**
 * Regression tests for issues found in the security/correctness review:
 * cookie flags without BETTER_AUTH_URL, server-side profile validation,
 * invite revocation on removal, and the atomic guards in guarded-writes.ts.
 */
import { env } from "cloudflare:workers";
import { secureCookiesFor } from "@workspace/accounts/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TeamDetailDto } from "../../src/shared/api-types";
import { app } from "../../src/worker/app";
import { getAuth } from "../../src/worker/auth";
import { createDatabase } from "../../src/worker/db/client";
import {
  acceptInvite,
  insertEntryInSprint,
  removeMemberKeepingAnAdmin,
  setRoleKeepingAnAdmin,
  updateEntryInSprint,
  updateSprintSafely,
} from "../../src/worker/guarded-writes";
import {
  createEntry,
  createSprint,
  createTeam,
  expectStatus,
  MONDAY,
  ORIGIN,
  signUp,
  teamWithSprint,
} from "../helpers";

const email = () => `h-${crypto.randomUUID().slice(0, 8)}@example.com`;
let ip = 0;

function post(testEnv: typeof env, path: string, body: Record<string, unknown>) {
  return app.fetch(
    new Request(`${ORIGIN}${path}`, {
      method: "POST",
      headers: {
        Origin: ORIGIN,
        "Content-Type": "application/json",
        "CF-Connecting-IP": `10.251.0.${++ip}`,
      },
      body: JSON.stringify(body),
    }),
    testEnv,
  );
}

/** Signs in (creating the account if new) with a freshly issued code. */
async function signInWith(testEnv: typeof env, body: { email: string; name?: string }) {
  const otp = await getAuth(testEnv).api.createVerificationOTP({
    body: { email: body.email, type: "sign-in" },
  });
  return post(testEnv, "/api/auth/sign-in/email-otp", { ...body, otp });
}

describe("session cookies", () => {
  it("are Secure and __Secure- prefixed when BETTER_AUTH_URL is unset", async () => {
    const { BETTER_AUTH_URL: _omit, ...rest } = env as typeof env & { BETTER_AUTH_URL?: string };
    const res = await signInWith(rest as typeof env, { name: "Sec", email: email() });
    expect(res.status).toBe(200);
    const cookies = res.headers.getSetCookie();
    const session = cookies.find((c) => c.includes("session_token"));
    expect(session).toMatch(/^__Secure-/);
    expect(session).toMatch(/;\s*Secure/i);
    expect(session).toMatch(/;\s*HttpOnly/i);
  });

  it("only drop Secure for an explicit plain-http origin (local dev)", () => {
    expect(secureCookiesFor(undefined)).toBe(true);
    expect(secureCookiesFor("https://diary.example.com")).toBe(true);
    expect(secureCookiesFor("http://localhost:5173")).toBe(false);
  });

  it("API responses carry HSTS", async () => {
    const res = await app.fetch(new Request(`${ORIGIN}/api/me`), env);
    expect(res.headers.get("Strict-Transport-Security")).toMatch(/max-age=/);
  });
});

describe("profile validation", () => {
  it("rejects a too-long name at sign-up", async () => {
    const res = await signInWith(env, { name: "x".repeat(81), email: email() });
    expect(res.status).toBe(400);
  });

  it("names the account after the address when the name is blank", async () => {
    const address = `grace.hopper-${crypto.randomUUID().slice(0, 4)}@example.com`;
    const res = await signInWith(env, { name: "   ", email: address });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: { name: string } }).user.name).toMatch(/^Grace Hopper/);
  });

  it("trims names at sign-up", async () => {
    const res = await signInWith(env, { name: "  Padded  ", email: email() });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: { name: string } }).user.name).toBe("Padded");
  });

  it("ignores a profile image sent with a code sign-up", async () => {
    const address = email();
    const otp = await getAuth(env).api.createVerificationOTP({
      body: { email: address, type: "sign-in" },
    });
    const res = await post(env, "/api/auth/sign-in/email-otp", {
      email: address,
      otp,
      name: "Pic",
      image: "https://example.com/x.png",
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: { image: string | null } }).user.image).toBeNull();
  });

  it("validates names and rejects images on update-user", async () => {
    const user = await signUp("Updater");
    const update = (body: unknown) => user.request("POST", "/api/auth/update-user", body);
    expect((await update({ name: "y".repeat(81) })).status).toBe(400);
    expect((await update({ image: "https://example.com/x.png" })).status).toBe(400);
    expect((await update({ name: " Renamed " })).status).toBe(200);
    const me = await user.json<{ user: { name: string } }>("GET", "/api/me");
    expect(me.user.name).toBe("Renamed");
  });
});

describe("removing a member", () => {
  it("rotates the invite so the removed member cannot rejoin with the old link", async () => {
    const { admin, member, team } = await teamWithSprint();
    const before = await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    const me = await member.json<{ user: { id: string } }>("GET", "/api/me");

    await expectStatus(
      await admin.request("DELETE", `/api/teams/${team.id}/members/${me.user.id}`),
      204,
    );
    await expectStatus(
      await member.request("POST", `/api/invites/${before.inviteCode}/accept`),
      404,
    );

    const after = await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(after.inviteCode).not.toBe(before.inviteCode);
  });

  it("does not rotate the invite when someone leaves on their own", async () => {
    const { admin, member, team } = await teamWithSprint();
    const before = await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    const me = await member.json<{ user: { id: string } }>("GET", "/api/me");
    await expectStatus(
      await member.request("DELETE", `/api/teams/${team.id}/members/${me.user.id}`),
      204,
    );
    const after = await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`);
    expect(after.inviteCode).toBe(before.inviteCode);
  });
});

describe("guarded writes", () => {
  const db = () => createDatabase(env.DB);
  const userId = (client: Awaited<ReturnType<typeof signUp>>) =>
    client.json<{ user: { id: string } }>("GET", "/api/me").then((m) => m.user.id);

  it("never leaves a team without an admin", async () => {
    const admin = await signUp("Solo admin");
    const team = await createTeam(admin);
    const id = await userId(admin);
    expect(await setRoleKeepingAnAdmin(db(), team.id, id, "member")).toBe(false);
    expect(await removeMemberKeepingAnAdmin(db(), team.id, id)).toBe(false);
  });

  it("lets one of two admins step down, but not both", async () => {
    const { admin, member, team } = await teamWithSprint();
    const [adminId, memberId] = [await userId(admin), await userId(member)];
    expect(await setRoleKeepingAnAdmin(db(), team.id, memberId, "admin")).toBe(true);
    // Simulates two concurrent "demote the other admin" requests.
    const results = await Promise.all([
      setRoleKeepingAnAdmin(db(), team.id, adminId, "member"),
      setRoleKeepingAnAdmin(db(), team.id, memberId, "member"),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("refuses sprint updates that would strand entries or overlap", async () => {
    const { admin, member, team, sprint } = await teamWithSprint();
    await createEntry(member, sprint.id, { startDate: "2026-03-13", endDate: "2026-03-13" });
    const shrunk = {
      id: sprint.id,
      teamId: team.id,
      name: sprint.name,
      startDate: MONDAY,
      weeks: 1,
    };
    expect(await updateSprintSafely(db(), shrunk, "2026-03-06", sprint)).toBe(false);

    const next = await createSprint(admin, team.id, { startDate: "2026-03-16", weeks: 1 });
    const grown = {
      id: sprint.id,
      teamId: team.id,
      name: sprint.name,
      startDate: MONDAY,
      weeks: 3,
    };
    expect(await updateSprintSafely(db(), grown, "2026-03-20", sprint)).toBe(false);
    expect(next.id).toBeTruthy();
  });

  it("refuses a sprint update based on a stale read (no lost update)", async () => {
    const { team, sprint } = await teamWithSprint();
    const renamed = {
      id: sprint.id,
      teamId: team.id,
      name: "Renamed",
      startDate: MONDAY,
      weeks: 2,
    };
    const staleRead = { ...sprint, startDate: "2026-02-23" };
    expect(await updateSprintSafely(db(), renamed, "2026-03-13", staleRead)).toBe(false);
    expect(await updateSprintSafely(db(), renamed, "2026-03-13", sprint)).toBe(true);
  });

  it("accepts an invite only while its code is current", async () => {
    const { admin, team } = await teamWithSprint();
    const joiner = await signUp("Joiner");
    const joinerId = await userId(joiner);
    expect(await acceptInvite(db(), "not-a-code", joinerId, Date.now())).toBeNull();
    const current =
      (await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`)).inviteCode ?? "";
    expect(await acceptInvite(db(), current, joinerId, Date.now())).toBe(team.id);
    // Idempotent for existing members.
    expect(await acceptInvite(db(), current, joinerId, Date.now())).toBe(team.id);
  });

  it("removes a member and rotates the invite in one transaction", async () => {
    const { admin, member, team } = await teamWithSprint();
    const before = (await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`)).inviteCode;
    expect(
      await removeMemberKeepingAnAdmin(db(), team.id, await userId(member), "fresh-code"),
    ).toBe(true);
    expect((await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`)).inviteCode).toBe(
      "fresh-code",
    );
    // A refused removal (last admin) leaves the code alone.
    expect(await removeMemberKeepingAnAdmin(db(), team.id, await userId(admin), "other-code")).toBe(
      false,
    );
    expect((await admin.json<TeamDetailDto>("GET", `/api/teams/${team.id}`)).inviteCode).toBe(
      "fresh-code",
    );
    expect(before).not.toBe("fresh-code");
  });

  it("refuses entry writes validated against stale sprint dates", async () => {
    const { member, sprint } = await teamWithSprint();
    const entry = await createEntry(member, sprint.id);
    const stale = { id: sprint.id, startDate: MONDAY, weeks: 4 }; // the sprint is really 2 weeks
    const now = Date.now();
    expect(
      await updateEntryInSprint(
        db(),
        {
          id: entry.id,
          startDate: MONDAY,
          endDate: "2026-03-27",
          text: "x",
          sentiment: "good",
          updatedAt: now,
        },
        stale,
      ),
    ).toBe(false);
    expect(
      await insertEntryInSprint(
        db(),
        {
          id: crypto.randomUUID(),
          sprintId: sprint.id,
          authorId: entry.authorId,
          startDate: "2026-03-27",
          endDate: "2026-03-27",
          text: "x",
          sentiment: "good",
          createdAt: now,
          updatedAt: now,
        },
        stale,
      ),
    ).toBe(false);
  });
});

describe("scale", () => {
  it("lists a team's sprints beyond D1's 100 bound-parameter limit", async () => {
    const admin = await signUp("Long-lived");
    const team = await createTeam(admin);
    // 120 one-week sprints, inserted directly to keep the test fast.
    const statements = Array.from({ length: 120 }, (_, i) => {
      const start = new Date(Date.UTC(2020, 0, 6 + i * 7)).toISOString().slice(0, 10);
      return env.DB.prepare(
        "insert into sprints (id, team_id, name, start_date, weeks, created_at) values (?, ?, ?, ?, 1, 0)",
      ).bind(crypto.randomUUID(), team.id, `S${i}`, start);
    });
    await env.DB.batch(statements);
    const sprints = await admin.json<unknown[]>("GET", `/api/teams/${team.id}/sprints`);
    expect(sprints).toHaveLength(120);
  });
});

describe("auth throttling", () => {
  it("rate-limits code guesses, even for signed-in users", async () => {
    const user = await signUp("Guesser");
    const statuses: number[] = [];
    // The limiter's 60 s windows are aligned to the wall clock, so a burst can
    // straddle a boundary. 2 * limit + 1 attempts always put more than the
    // limit (20) into one window; stop at the first 429.
    for (let i = 0; i < 41 && !statuses.includes(429); i++) {
      const res = await user.request("POST", "/api/auth/sign-in/email-otp", {
        email: user.email,
        otp: String(100000 + i),
      });
      statuses.push(res.status);
    }
    expect(statuses).toContain(429);
  });
});

describe("requesting a sign-in email answers the same for existing and new emails", () => {
  // No email provider in this env: sending fails in the background, after
  // the response, which is the point.
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("rejects a too-long name for both", async () => {
    const existing = await signUp("Existing");
    for (const address of [existing.email, email()]) {
      const res = await post(env, "/api/auth/sign-in/magic-link", {
        name: "z".repeat(81),
        email: address,
        callbackURL: "/",
      });
      expect(res.status).toBe(400);
    }
  });

  it("gives the same answer for both", async () => {
    const existing = await signUp("Existing");
    const answers = [];
    for (const address of [existing.email, email()]) {
      const res = await post(env, "/api/auth/sign-in/magic-link", {
        name: "  Padded  ",
        email: address,
        callbackURL: "/",
      });
      answers.push([res.status, await res.text()]);
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]?.[0]).toBe(200);
  });
});

describe("auth throttling scope", () => {
  it("never throttles sign-out", async () => {
    const user = await signUp("Leaver");
    for (let i = 0; i < 25; i++) {
      expect((await user.request("POST", "/api/auth/sign-out", {})).status).not.toBe(429);
    }
  });
});
