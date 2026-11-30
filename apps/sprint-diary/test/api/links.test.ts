import { describe, expect, it } from "vitest";
import type { BoardDto } from "../../src/shared/api-types";
import {
  createEntry,
  createLink,
  createSprint,
  createTeam,
  expectStatus,
  joinTeam,
  signUp,
  teamWithSprint,
} from "../helpers";

/** Admin and member each with one entry in the same sprint, plus a third teammate. */
async function setup() {
  const ctx = await teamWithSprint();
  const third = await signUp("Third");
  await joinTeam(third, ctx.admin, ctx.team.id);
  const mine = await createEntry(ctx.member, ctx.sprint.id, { text: "member's" });
  const theirs = await createEntry(ctx.admin, ctx.sprint.id, { text: "admin's" });
  return { ...ctx, third, mine, theirs };
}

describe("create link", () => {
  it("links my entry to a teammate's", async () => {
    const { member, sprint, mine, theirs } = await setup();
    const link = await createLink(member, sprint.id, mine.id, theirs.id);
    expect(link).toMatchObject({ sprintId: sprint.id, fromEntryId: mine.id, toEntryId: theirs.id });
    const board = await member.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.links).toEqual([link]);
  });

  it("links two of my own entries", async () => {
    const { member, sprint, mine } = await setup();
    const other = await createEntry(member, sprint.id);
    await createLink(member, sprint.id, mine.id, other.id);
  });

  it("rejects duplicates in the same direction (409)", async () => {
    const { member, sprint, mine, theirs } = await setup();
    await createLink(member, sprint.id, mine.id, theirs.id);
    const body = await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/links`, {
        fromEntryId: mine.id,
        toEntryId: theirs.id,
      }),
      409,
    );
    expect(body.error.code).toBe("conflict");
  });

  it("rejects duplicates in the reverse direction (409)", async () => {
    const { admin, member, sprint, mine, theirs } = await setup();
    await createLink(member, sprint.id, mine.id, theirs.id);
    await expectStatus(
      await admin.request("POST", `/api/sprints/${sprint.id}/links`, {
        fromEntryId: theirs.id,
        toEntryId: mine.id,
      }),
      409,
    );
  });

  it("does not treat a link sharing one end as a duplicate", async () => {
    const { admin, member, sprint, mine, theirs } = await setup();
    const third = await createEntry(admin, sprint.id);
    await createLink(member, sprint.id, mine.id, theirs.id);
    await createLink(admin, sprint.id, theirs.id, third.id);
    await createLink(member, sprint.id, mine.id, third.id);
  });

  it("rejects a self-link (400)", async () => {
    const { member, sprint, mine } = await setup();
    await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/links`, {
        fromEntryId: mine.id,
        toEntryId: mine.id,
      }),
      400,
    );
  });

  it("rejects malformed bodies (400)", async () => {
    const { member, sprint, mine } = await setup();
    await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/links`, { fromEntryId: mine.id }),
      400,
    );
    await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/links`, {
        fromEntryId: mine.id,
        toEntryId: "",
      }),
      400,
    );
  });

  it("only starts from the caller's own entry (403)", async () => {
    const { member, third, sprint, mine, theirs } = await setup();
    await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/links`, {
        fromEntryId: theirs.id,
        toEntryId: mine.id,
      }),
      403,
    );
    await expectStatus(
      await third.request("POST", `/api/sprints/${sprint.id}/links`, {
        fromEntryId: mine.id,
        toEntryId: theirs.id,
      }),
      403,
    );
  });

  it("returns 404 for entries in another sprint", async () => {
    const { admin, member, team, sprint, mine } = await setup();
    const next = await createSprint(admin, team.id, { startDate: "2026-03-16", weeks: 1 });
    const elsewhere = await createEntry(member, next.id, {
      startDate: "2026-03-16",
      endDate: "2026-03-16",
    });

    await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/links`, {
        fromEntryId: mine.id,
        toEntryId: elsewhere.id,
      }),
      404,
    );
    await expectStatus(
      await member.request("POST", `/api/sprints/${next.id}/links`, {
        fromEntryId: elsewhere.id,
        toEntryId: mine.id,
      }),
      404,
    );
  });

  it("returns 404 for unknown entries and entries in another team", async () => {
    const { member, sprint, mine } = await setup();
    await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/links`, {
        fromEntryId: mine.id,
        toEntryId: "nope",
      }),
      404,
    );

    const foreignTeam = await createTeam(member, "Side project");
    const foreignSprint = await createSprint(member, foreignTeam.id);
    const foreign = await createEntry(member, foreignSprint.id);
    await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/links`, {
        fromEntryId: mine.id,
        toEntryId: foreign.id,
      }),
      404,
    );
  });

  it("returns 404 to outsiders", async () => {
    const { sprint, mine, theirs } = await setup();
    const outsider = await signUp();
    await expectStatus(
      await outsider.request("POST", `/api/sprints/${sprint.id}/links`, {
        fromEntryId: mine.id,
        toEntryId: theirs.id,
      }),
      404,
    );
  });
});

describe("delete link", () => {
  it("the source entry's author can delete it", async () => {
    const { member, sprint, mine, theirs } = await setup();
    const link = await createLink(member, sprint.id, mine.id, theirs.id);
    await expectStatus(await member.request("DELETE", `/api/links/${link.id}`), 204);
    const board = await member.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.links).toEqual([]);
    await expectStatus(await member.request("DELETE", `/api/links/${link.id}`), 404);
  });

  it("the target entry's author can delete it", async () => {
    const { admin, member, sprint, mine, theirs } = await setup();
    const link = await createLink(member, sprint.id, mine.id, theirs.id);
    await expectStatus(await admin.request("DELETE", `/api/links/${link.id}`), 204);
  });

  it("a teammate touching neither end gets 403", async () => {
    const { member, third, sprint, mine, theirs } = await setup();
    const link = await createLink(member, sprint.id, mine.id, theirs.id);
    await expectStatus(await third.request("DELETE", `/api/links/${link.id}`), 403);
    const board = await member.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.links).toEqual([link]);
  });

  it("an outsider gets 404", async () => {
    const { member, sprint, mine, theirs } = await setup();
    const link = await createLink(member, sprint.id, mine.id, theirs.id);
    const outsider = await signUp();
    await expectStatus(await outsider.request("DELETE", `/api/links/${link.id}`), 404);
    await expectStatus(await outsider.request("DELETE", "/api/links/nope"), 404);
  });

  it("after deletion the pair can be linked again", async () => {
    const { admin, member, sprint, mine, theirs } = await setup();
    const link = await createLink(member, sprint.id, mine.id, theirs.id);
    await admin.json("DELETE", `/api/links/${link.id}`, undefined, 204);
    await createLink(admin, sprint.id, theirs.id, mine.id);
  });
});
