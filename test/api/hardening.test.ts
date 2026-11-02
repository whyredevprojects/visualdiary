/**
 * Regression tests for issues found in the security/correctness review:
 * cookie flags without BETTER_AUTH_URL, server-side profile validation,
 * invite revocation on removal, and the atomic guards in guarded-writes.ts.
 */
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { TeamDetailDto } from "../../src/shared/api-types";
import { app } from "../../src/worker/app";
import { secureCookiesFor } from "../../src/worker/auth";
import { createDatabase } from "../../src/worker/db/client";
import {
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

const PASSWORD = "correct horse battery";
const email = () => `h-${crypto.randomUUID().slice(0, 8)}@example.com`;
let ip = 0;

function signUpWith(testEnv: typeof env, body: Record<string, unknown>) {
  return app.fetch(
    new Request(`${ORIGIN}/api/auth/sign-up/email`, {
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

describe("session cookies", () => {
  it("are Secure and __Secure- prefixed when BETTER_AUTH_URL is unset", async () => {
    const { BETTER_AUTH_URL: _omit, ...rest } = env as typeof env & { BETTER_AUTH_URL?: string };
    const res = await signUpWith(rest as typeof env, {
      name: "Sec",
      email: email(),
      password: PASSWORD,
    });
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
  it.each([
    ["too long", "x".repeat(81)],
    ["blank", "   "],
  ])("rejects a %s name at sign-up", async (_label, name) => {
    const res = await signUpWith(env, { name, email: email(), password: PASSWORD });
    expect(res.status).toBe(400);
  });

  it("trims names at sign-up", async () => {
    const res = await signUpWith(env, { name: "  Padded  ", email: email(), password: PASSWORD });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { user: { name: string } }).user.name).toBe("Padded");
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
    expect(await updateSprintSafely(db(), shrunk, "2026-03-06")).toBe(false);

    const next = await createSprint(admin, team.id, { startDate: "2026-03-16", weeks: 1 });
    const grown = {
      id: sprint.id,
      teamId: team.id,
      name: sprint.name,
      startDate: MONDAY,
      weeks: 3,
    };
    expect(await updateSprintSafely(db(), grown, "2026-03-20")).toBe(false);
    expect(next.id).toBeTruthy();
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
