import { describe, expect, it } from "vitest";
import type { BoardDto, MeDto, SprintDto } from "../../src/shared/api-types";
import {
  createEntry,
  createSprint,
  createTeam,
  expectStatus,
  joinTeam,
  MONDAY,
  signUp,
  teamWithSprint,
} from "../helpers";

async function adminTeam() {
  const admin = await signUp("Admin");
  const team = await createTeam(admin);
  return { admin, team };
}

describe("create sprint", () => {
  it("creates a sprint with derived end date and zero counts", async () => {
    const { admin, team } = await adminTeam();
    const sprint = await createSprint(admin, team.id, {
      name: "  Sprint 1 ",
      startDate: MONDAY,
      weeks: 2,
    });
    expect(sprint).toMatchObject({
      teamId: team.id,
      name: "Sprint 1",
      startDate: "2026-03-02",
      endDate: "2026-03-13",
      weeks: 2,
      counts: { good: 0, neutral: 0, bad: 0 },
    });
  });

  it("defaults to two weeks", async () => {
    const { admin, team } = await adminTeam();
    const sprint = await admin.json<SprintDto>(
      "POST",
      `/api/teams/${team.id}/sprints`,
      { name: "Default", startDate: MONDAY },
      201,
    );
    expect(sprint.weeks).toBe(2);
    expect(sprint.endDate).toBe("2026-03-13");
  });

  it("is admin-only (403 for members)", async () => {
    const { admin, team } = await adminTeam();
    const member = await signUp("Member");
    await joinTeam(member, admin, team.id);
    await expectStatus(
      await member.request("POST", `/api/teams/${team.id}/sprints`, {
        name: "S",
        startDate: MONDAY,
        weeks: 1,
      }),
      403,
    );
  });

  it.each(["2026-03-03", "2026-03-06", "2026-03-07", "2026-03-08"])(
    "rejects a non-Monday start (%s)",
    async (day) => {
      const { admin, team } = await adminTeam();
      const body = await expectStatus(
        await admin.request("POST", `/api/teams/${team.id}/sprints`, {
          name: "S",
          startDate: day,
          weeks: 1,
        }),
        400,
      );
      expect(body.error.fields).toHaveProperty("startDate");
    },
  );

  // Regression: zod 4 refinements don't short-circuit, so a chained
  // isMonday() check used to throw on malformed dates (→ 500).
  it.each(["2026-02-30", "not-a-date", ""])(
    "rejects a malformed start date (%j) with 400",
    async (day) => {
      const { admin, team } = await adminTeam();
      await expectStatus(
        await admin.request("POST", `/api/teams/${team.id}/sprints`, {
          name: "S",
          startDate: day,
          weeks: 1,
        }),
        400,
      );
    },
  );

  it("rejects a malformed start date on update with 400", async () => {
    const { admin, sprint } = await teamWithSprint();
    await expectStatus(
      await admin.request("PATCH", `/api/sprints/${sprint.id}`, { startDate: "2026-02-30" }),
      400,
    );
  });

  it.each([0, 5, 1.5, -1, "2"])("rejects weeks = %j", async (weeks) => {
    const { admin, team } = await adminTeam();
    await expectStatus(
      await admin.request("POST", `/api/teams/${team.id}/sprints`, {
        name: "S",
        startDate: MONDAY,
        weeks,
      }),
      400,
    );
  });

  it.each([1, 4])("accepts weeks = %i", async (weeks) => {
    const { admin, team } = await adminTeam();
    const sprint = await createSprint(admin, team.id, { weeks });
    expect(sprint.weeks).toBe(weeks);
  });

  it("rejects overlapping sprints with 409", async () => {
    const { admin, team } = await adminTeam();
    await createSprint(admin, team.id, { startDate: MONDAY, weeks: 2 }); // 03-02 … 03-13
    for (const [startDate, weeks] of [
      ["2026-03-02", 1],
      ["2026-03-09", 2],
      ["2026-02-23", 2], // ends 03-06, inside
      ["2026-02-16", 4], // swallows it
    ] as const) {
      await expectStatus(
        await admin.request("POST", `/api/teams/${team.id}/sprints`, {
          name: "Clash",
          startDate,
          weeks,
        }),
        409,
      );
    }
  });

  it("allows back-to-back sprints and overlapping sprints in different teams", async () => {
    const { admin, team } = await adminTeam();
    await createSprint(admin, team.id, { startDate: MONDAY, weeks: 2 });
    await createSprint(admin, team.id, { startDate: "2026-03-16", weeks: 1 });
    await createSprint(admin, team.id, { startDate: "2026-02-23", weeks: 1 });

    const other = await createTeam(admin, "Other");
    await createSprint(admin, other.id, { startDate: MONDAY, weeks: 2 });
  });
});

describe("list sprints", () => {
  it("lists newest first with sentiment counts", async () => {
    const { admin, member, team } = await teamWithSprint(); // MONDAY, 2 weeks
    const later = await createSprint(admin, team.id, {
      name: "Later",
      startDate: "2026-03-16",
      weeks: 1,
    });
    const earlier = await createSprint(admin, team.id, {
      name: "Earlier",
      startDate: "2026-02-16",
      weeks: 2,
    });
    const board = (await member.json<SprintDto[]>("GET", `/api/teams/${team.id}/sprints`)).find(
      (s) => s.startDate === MONDAY,
    );
    if (!board) throw new Error("missing sprint");

    await createEntry(member, board.id, { sentiment: "good" });
    await createEntry(member, board.id, { sentiment: "good" });
    await createEntry(admin, board.id, { sentiment: "bad" });
    await createEntry(admin, later.id, {
      startDate: "2026-03-16",
      endDate: "2026-03-16",
      sentiment: "neutral",
    });

    const list = await member.json<SprintDto[]>("GET", `/api/teams/${team.id}/sprints`);
    expect(list.map((s) => s.id)).toEqual([later.id, board.id, earlier.id]);
    expect(list.map((s) => s.counts)).toEqual([
      { good: 0, neutral: 1, bad: 0 },
      { good: 2, neutral: 0, bad: 1 },
      { good: 0, neutral: 0, bad: 0 },
    ]);
  });

  it("is empty for a new team", async () => {
    const { admin, team } = await adminTeam();
    expect(await admin.json<SprintDto[]>("GET", `/api/teams/${team.id}/sprints`)).toEqual([]);
  });
});

describe("update sprint", () => {
  it("renames and resizes", async () => {
    const { admin, sprint } = await teamWithSprint();
    const updated = await admin.json<SprintDto>("PATCH", `/api/sprints/${sprint.id}`, {
      name: "Renamed",
      weeks: 3,
    });
    expect(updated).toMatchObject({
      id: sprint.id,
      name: "Renamed",
      weeks: 3,
      endDate: "2026-03-20",
    });
    const board = await admin.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.sprint).toMatchObject({ name: "Renamed", weeks: 3 });
  });

  it("moves the start date", async () => {
    const { admin, sprint } = await teamWithSprint();
    const moved = await admin.json<SprintDto>("PATCH", `/api/sprints/${sprint.id}`, {
      startDate: "2026-04-06",
    });
    expect(moved).toMatchObject({ startDate: "2026-04-06", endDate: "2026-04-17" });
  });

  it("does not report zero counts for a sprint that has entries", async () => {
    const { admin, member, sprint } = await teamWithSprint();
    await createEntry(member, sprint.id, { sentiment: "bad" });
    const updated = await admin.json<SprintDto>("PATCH", `/api/sprints/${sprint.id}`, {
      name: "Renamed",
    });
    expect(updated.counts).toEqual({ good: 0, neutral: 0, bad: 1 });
  });

  it("rejects an empty update, a non-Monday or bad weeks with 400", async () => {
    const { admin, sprint } = await teamWithSprint();
    await expectStatus(await admin.request("PATCH", `/api/sprints/${sprint.id}`, {}), 400);
    await expectStatus(
      await admin.request("PATCH", `/api/sprints/${sprint.id}`, { startDate: "2026-03-04" }),
      400,
    );
    await expectStatus(
      await admin.request("PATCH", `/api/sprints/${sprint.id}`, { weeks: 5 }),
      400,
    );
  });

  it("is admin-only (403) and hidden from outsiders (404)", async () => {
    const { member, sprint } = await teamWithSprint();
    await expectStatus(
      await member.request("PATCH", `/api/sprints/${sprint.id}`, { name: "Mine" }),
      403,
    );
    const outsider = await signUp();
    await expectStatus(
      await outsider.request("PATCH", `/api/sprints/${sprint.id}`, { name: "Mine" }),
      404,
    );
  });

  it("rejects a change that overlaps another sprint (409)", async () => {
    const { admin, team, sprint } = await teamWithSprint();
    await createSprint(admin, team.id, { startDate: "2026-03-16", weeks: 1 });
    await expectStatus(
      await admin.request("PATCH", `/api/sprints/${sprint.id}`, { weeks: 3 }),
      409,
    );
    await expectStatus(
      await admin.request("PATCH", `/api/sprints/${sprint.id}`, { startDate: "2026-03-09" }),
      409,
    );
  });

  it("does not conflict with itself", async () => {
    const { admin, sprint } = await teamWithSprint();
    const res = await admin.json<SprintDto>("PATCH", `/api/sprints/${sprint.id}`, {
      startDate: "2026-03-09",
    });
    expect(res.startDate).toBe("2026-03-09");
  });

  it("refuses to strand entries when shrinking or moving (409)", async () => {
    const { admin, member, sprint } = await teamWithSprint();
    await createEntry(member, sprint.id, { startDate: "2026-03-10", endDate: "2026-03-10" });
    await expectStatus(
      await admin.request("PATCH", `/api/sprints/${sprint.id}`, { weeks: 1 }),
      409,
    );
    await expectStatus(
      await admin.request("PATCH", `/api/sprints/${sprint.id}`, { startDate: "2026-03-16" }),
      409,
    );
    await expectStatus(
      await admin.request("PATCH", `/api/sprints/${sprint.id}`, { startDate: "2026-02-23" }),
      409,
    );
    // Moving by a week keeps 03-10 inside; growing is fine too.
    await admin.json("PATCH", `/api/sprints/${sprint.id}`, { startDate: "2026-03-09", weeks: 1 });
    await admin.json("PATCH", `/api/sprints/${sprint.id}`, { weeks: 3 });
  });

  it("allows shrinking when the entries still fit", async () => {
    const { admin, member, sprint } = await teamWithSprint();
    await createEntry(member, sprint.id, { startDate: "2026-03-03", endDate: "2026-03-06" });
    const res = await admin.json<SprintDto>("PATCH", `/api/sprints/${sprint.id}`, { weeks: 1 });
    expect(res.endDate).toBe("2026-03-06");
  });
});

describe("delete sprint", () => {
  it("admin deletes a sprint with its entries", async () => {
    const { admin, member, team, sprint } = await teamWithSprint();
    await createEntry(member, sprint.id);
    await expectStatus(await admin.request("DELETE", `/api/sprints/${sprint.id}`), 204);
    await expectStatus(await member.request("GET", `/api/sprints/${sprint.id}/board`), 404);
    expect(await admin.json<SprintDto[]>("GET", `/api/teams/${team.id}/sprints`)).toEqual([]);
  });

  it("is admin-only (403) and hidden from outsiders (404)", async () => {
    const { member, sprint } = await teamWithSprint();
    await expectStatus(await member.request("DELETE", `/api/sprints/${sprint.id}`), 403);
    const outsider = await signUp();
    await expectStatus(await outsider.request("DELETE", `/api/sprints/${sprint.id}`), 404);
  });
});

describe("board", () => {
  it("returns team, sprint, people, entries and links", async () => {
    const { admin, member, team, sprint } = await teamWithSprint();
    const a = await createEntry(admin, sprint.id, { sentiment: "good" });
    const b = await createEntry(member, sprint.id, {
      sentiment: "bad",
      startDate: "2026-03-03",
      endDate: "2026-03-04",
    });
    const link = await member.json(
      "POST",
      `/api/sprints/${sprint.id}/links`,
      { fromEntryId: b.id, toEntryId: a.id },
      201,
    );

    const board = await member.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.team).toEqual({ id: team.id, name: team.name, role: "member" });
    expect(board.sprint).toMatchObject({ id: sprint.id, counts: { good: 1, neutral: 0, bad: 1 } });
    expect(board.people.map((p) => [p.name, p.isMember])).toEqual([
      ["Admin", true],
      ["Member", true],
    ]);
    expect(board.entries.map((e) => e.id).sort()).toEqual([a.id, b.id].sort());
    expect(board.links).toEqual([link]);
  });

  it("keeps former members who wrote entries, flagged isMember: false", async () => {
    const { admin, member, team, sprint } = await teamWithSprint();
    const quiet = await signUp("Quiet");
    await joinTeam(quiet, admin, team.id);
    await createEntry(member, sprint.id);

    const ids = async (c: typeof admin) => (await c.json<MeDto>("GET", "/api/me")).user.id;
    const [memberId, quietId] = [await ids(member), await ids(quiet)];
    await member.json("DELETE", `/api/teams/${team.id}/members/${memberId}`, undefined, 204);
    await quiet.json("DELETE", `/api/teams/${team.id}/members/${quietId}`, undefined, 204);

    const board = await admin.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.people).toEqual([
      { id: expect.any(String), name: "Admin", isMember: true },
      { id: memberId, name: "Member", isMember: false },
    ]);
    expect(board.entries).toHaveLength(1);

    // The former member can no longer see the board.
    await expectStatus(await member.request("GET", `/api/sprints/${sprint.id}/board`), 404);
  });

  it("only shows this sprint's entries", async () => {
    const { admin, team, sprint } = await teamWithSprint();
    const other = await createSprint(admin, team.id, { startDate: "2026-03-16", weeks: 1 });
    await createEntry(admin, other.id, { startDate: "2026-03-16", endDate: "2026-03-16" });
    const board = await admin.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.entries).toEqual([]);
  });

  it("returns 404 to outsiders and for unknown sprints", async () => {
    const { sprint } = await teamWithSprint();
    const outsider = await signUp();
    await expectStatus(await outsider.request("GET", `/api/sprints/${sprint.id}/board`), 404);
    await expectStatus(await outsider.request("GET", "/api/sprints/nope/board"), 404);
  });
});
