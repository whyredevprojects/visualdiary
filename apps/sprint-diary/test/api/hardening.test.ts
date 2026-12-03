/**
 * Regression tests for issues found in the security/correctness review:
 * invite revocation on removal and the atomic guards in guarded-writes.ts.
 * (The sign-in half moved to apps/accounts/test with central login.)
 */
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import type { TeamDetailDto } from "../../src/shared/api-types";
import { app } from "../../src/worker/app";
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

describe("security headers", () => {
  it("API responses carry HSTS", async () => {
    const res = await app.fetch(new Request(`${ORIGIN}/api/me`), env);
    expect(res.headers.get("Strict-Transport-Security")).toMatch(/max-age=/);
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
