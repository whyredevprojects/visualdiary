import { describe, expect, it } from "vitest";
import type { BoardDto, EntryDto } from "../../src/shared/api-types";
import {
  createEntry,
  createLink,
  createSprint,
  expectStatus,
  MONDAY,
  signUp,
  teamWithSprint,
} from "../helpers";

const valid = { startDate: MONDAY, endDate: MONDAY, text: "Shipped it", sentiment: "good" };

describe("create entry", () => {
  it("creates an entry on behalf of the caller", async () => {
    const { member, sprint } = await teamWithSprint();
    const entry = await createEntry(member, sprint.id, {
      startDate: "2026-03-04",
      endDate: "2026-03-10",
      text: "  Debugging the build \n",
      sentiment: "bad",
    });
    expect(entry).toMatchObject({
      sprintId: sprint.id,
      startDate: "2026-03-04",
      endDate: "2026-03-10",
      text: "Debugging the build",
      sentiment: "bad",
    });
    expect(entry.createdAt).toBe(entry.updatedAt);
    const board = await member.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.entries).toEqual([entry]);
  });

  it("accepts the first and last day of the sprint", async () => {
    const { member, sprint } = await teamWithSprint();
    const entry = await createEntry(member, sprint.id, {
      startDate: "2026-03-02",
      endDate: "2026-03-13",
    });
    expect(entry.endDate).toBe(sprint.endDate);
  });

  it.each([
    ["before the sprint", "2026-02-27", "2026-03-02"],
    ["after the sprint", "2026-03-13", "2026-03-16"],
    ["entirely outside", "2026-04-06", "2026-04-07"],
    ["starting on a Saturday", "2026-03-07", "2026-03-09"],
    ["ending on a Sunday", "2026-03-06", "2026-03-08"],
    ["end before start", "2026-03-05", "2026-03-04"],
    ["an impossible date", "2026-02-31", "2026-03-02"],
    ["a malformed date", "March 2nd", "2026-03-02"],
  ])("rejects dates %s with 400", async (_label, startDate, endDate) => {
    const { member, sprint } = await teamWithSprint();
    const body = await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/entries`, {
        ...valid,
        startDate,
        endDate,
      }),
      400,
    );
    expect(body.error.code).toBe("bad_request");
  });

  it("names the offending field", async () => {
    const { member, sprint } = await teamWithSprint();
    const outside = await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/entries`, {
        ...valid,
        endDate: "2026-03-16",
      }),
      400,
    );
    expect(outside.error.fields).toHaveProperty("endDate");
    const reversed = await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/entries`, {
        ...valid,
        startDate: "2026-03-04",
        endDate: "2026-03-03",
      }),
      400,
    );
    expect(reversed.error.fields).toHaveProperty("endDate");
  });

  it("enforces text limits after trimming", async () => {
    const { member, sprint } = await teamWithSprint();
    const post = (text: unknown) =>
      member.request("POST", `/api/sprints/${sprint.id}/entries`, { ...valid, text });
    await expectStatus(await post(""), 400);
    await expectStatus(await post("   \n\t "), 400);
    await expectStatus(await post("x".repeat(501)), 400);
    await expectStatus(await post(42), 400);
    const max = await createEntry(member, sprint.id, { text: "x".repeat(500) });
    expect(max.text).toHaveLength(500);
    const padded = await createEntry(member, sprint.id, { text: `  ${"y".repeat(500)}  ` });
    expect(padded.text).toHaveLength(500);
  });

  it("rejects an unknown sentiment and missing fields", async () => {
    const { member, sprint } = await teamWithSprint();
    await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/entries`, {
        ...valid,
        sentiment: "great",
      }),
      400,
    );
    await expectStatus(
      await member.request("POST", `/api/sprints/${sprint.id}/entries`, { text: "hi" }),
      400,
    );
  });

  it("ignores attempts to set id, author or sprint", async () => {
    const { admin, member, team, sprint } = await teamWithSprint();
    const other = await createSprint(admin, team.id, { startDate: "2026-03-16", weeks: 1 });
    const entry = await member.json<EntryDto>(
      "POST",
      `/api/sprints/${sprint.id}/entries`,
      { ...valid, id: "chosen", authorId: "someone", sprintId: other.id },
      201,
    );
    expect(entry.id).not.toBe("chosen");
    expect(entry.authorId).not.toBe("someone");
    expect(entry.sprintId).toBe(sprint.id);
  });

  it("returns 404 to outsiders", async () => {
    const { sprint } = await teamWithSprint();
    const outsider = await signUp();
    await expectStatus(
      await outsider.request("POST", `/api/sprints/${sprint.id}/entries`, valid),
      404,
    );
  });
});

describe("update entry", () => {
  it("lets the author change text, sentiment and dates", async () => {
    const { member, sprint } = await teamWithSprint();
    const entry = await createEntry(member, sprint.id);
    const updated = await member.json<EntryDto>("PATCH", `/api/entries/${entry.id}`, {
      text: "  Revised ",
      sentiment: "neutral",
      endDate: "2026-03-03",
    });
    expect(updated).toMatchObject({
      id: entry.id,
      text: "Revised",
      sentiment: "neutral",
      startDate: MONDAY,
      endDate: "2026-03-03",
      createdAt: entry.createdAt,
    });
    expect(updated.updatedAt).toBeGreaterThanOrEqual(entry.updatedAt);

    const board = await member.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.entries).toEqual([updated]);
  });

  it("checks the merged dates", async () => {
    const { member, sprint } = await teamWithSprint();
    const entry = await createEntry(member, sprint.id, {
      startDate: "2026-03-04",
      endDate: "2026-03-05",
    });
    const patch = (body: unknown) => member.request("PATCH", `/api/entries/${entry.id}`, body);
    await expectStatus(await patch({ startDate: "2026-03-06" }), 400); // after existing end
    await expectStatus(await patch({ endDate: "2026-03-03" }), 400); // before existing start
    await expectStatus(await patch({ endDate: "2026-03-07" }), 400); // Saturday
    await expectStatus(await patch({ endDate: "2026-03-16" }), 400); // outside sprint
    // Moving both together is fine.
    const moved = await member.json<EntryDto>("PATCH", `/api/entries/${entry.id}`, {
      startDate: "2026-03-10",
      endDate: "2026-03-11",
    });
    expect([moved.startDate, moved.endDate]).toEqual(["2026-03-10", "2026-03-11"]);
  });

  it("rejects an empty patch and invalid values", async () => {
    const { member, sprint } = await teamWithSprint();
    const entry = await createEntry(member, sprint.id);
    await expectStatus(await member.request("PATCH", `/api/entries/${entry.id}`, {}), 400);
    await expectStatus(
      await member.request("PATCH", `/api/entries/${entry.id}`, { text: "  " }),
      400,
    );
    await expectStatus(
      await member.request("PATCH", `/api/entries/${entry.id}`, { text: "z".repeat(501) }),
      400,
    );
    await expectStatus(
      await member.request("PATCH", `/api/entries/${entry.id}`, { sentiment: "meh" }),
      400,
    );
  });

  it("is author-only: 403 for a teammate (even an admin), 404 for an outsider", async () => {
    const { admin, member, sprint } = await teamWithSprint();
    const entry = await createEntry(member, sprint.id);
    await expectStatus(
      await admin.request("PATCH", `/api/entries/${entry.id}`, { text: "Hijacked" }),
      403,
    );
    const outsider = await signUp();
    await expectStatus(
      await outsider.request("PATCH", `/api/entries/${entry.id}`, { text: "Hijacked" }),
      404,
    );
    await expectStatus(await member.request("PATCH", "/api/entries/nope", { text: "x" }), 404);

    const board = await member.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.entries[0]?.text).toBe("Did a thing");
  });
});

describe("delete entry", () => {
  it("lets the author delete", async () => {
    const { member, sprint } = await teamWithSprint();
    const entry = await createEntry(member, sprint.id);
    await expectStatus(await member.request("DELETE", `/api/entries/${entry.id}`), 204);
    const board = await member.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.entries).toEqual([]);
    await expectStatus(await member.request("DELETE", `/api/entries/${entry.id}`), 404);
  });

  it("is author-only: 403 for a teammate, 404 for an outsider", async () => {
    const { admin, member, sprint } = await teamWithSprint();
    const entry = await createEntry(member, sprint.id);
    await expectStatus(await admin.request("DELETE", `/api/entries/${entry.id}`), 403);
    const outsider = await signUp();
    await expectStatus(await outsider.request("DELETE", `/api/entries/${entry.id}`), 404);
    const board = await member.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.entries).toHaveLength(1);
  });

  it("cascades to links at either end", async () => {
    const { admin, member, sprint } = await teamWithSprint();
    const a = await createEntry(member, sprint.id, { text: "A" });
    const b = await createEntry(admin, sprint.id, { text: "B" });
    const c = await createEntry(admin, sprint.id, { text: "C" });
    const d = await createEntry(member, sprint.id, { text: "D" });
    await createLink(member, sprint.id, a.id, b.id); // a is the source
    await createLink(admin, sprint.id, c.id, a.id); // a is the target
    const keep = await createLink(admin, sprint.id, b.id, c.id);
    await createLink(member, sprint.id, d.id, b.id);

    await member.json("DELETE", `/api/entries/${a.id}`, undefined, 204);
    const board = await admin.json<BoardDto>("GET", `/api/sprints/${sprint.id}/board`);
    expect(board.links).toHaveLength(2);
    expect(board.links).toContainEqual(keep);
    expect(board.links.every((l) => l.fromEntryId !== a.id && l.toEntryId !== a.id)).toBe(true);
  });
});
