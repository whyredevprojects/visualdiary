import { and, count, eq, inArray, notExists, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { BoardDto, EntryDto, LinkDto, PersonDto, SprintDto } from "../../shared/api-types";
import { sprintDays, sprintEndDate } from "../../shared/dates";
import { createEntrySchema, createLinkSchema, updateSprintSchema } from "../../shared/schemas";
import { assertAdmin, requireSprint } from "../access";
import { entries, links, sprints, teamMembers, users } from "../db/schema";
import { toEntryDto, toLinkDto, toSprintDto } from "../dto";
import type { AppEnv } from "../env";
import { insertEntryInSprint, updateSprintSafely } from "../guarded-writes";
import { isUniqueViolation } from "../lib/db-errors";
import { conflict, forbidden, notFound } from "../lib/errors";
import { newId } from "../lib/ids";
import { parseBody } from "../lib/validation";
import { requireUser } from "../middleware";
import { assertEntryDates, assertNoOverlap } from "../sprint-rules";

export const sprintRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/:sprintId/board", async (c) => {
    const { db, user } = c.var;
    const { sprint, role, teamName } = await requireSprint(db, c.req.param("sprintId"), user.id);

    const [entryRows, linkRows, memberRows] = await Promise.all([
      db.select().from(entries).where(eq(entries.sprintId, sprint.id)),
      db.select().from(links).where(eq(links.sprintId, sprint.id)),
      db
        .select({ id: users.id, name: users.name })
        .from(teamMembers)
        .innerJoin(users, eq(users.id, teamMembers.userId))
        .where(eq(teamMembers.teamId, sprint.teamId)),
    ]);

    // People who left the team keep their lane if they wrote something.
    const memberIds = new Set(memberRows.map((m) => m.id));
    const hasFormer = entryRows.some((e) => !memberIds.has(e.authorId));
    // A join rather than `id IN (…)`: D1 caps bound parameters at 100.
    const formerRows = hasFormer
      ? await db
          .selectDistinct({ id: users.id, name: users.name })
          .from(entries)
          .innerJoin(users, eq(users.id, entries.authorId))
          .where(
            and(
              eq(entries.sprintId, sprint.id),
              notExists(
                db
                  .select({ one: sql`1` })
                  .from(teamMembers)
                  .where(
                    and(eq(teamMembers.teamId, sprint.teamId), eq(teamMembers.userId, users.id)),
                  ),
              ),
            ),
          )
      : [];

    const people: PersonDto[] = [
      ...memberRows.map((m) => ({ ...m, isMember: true })),
      ...formerRows.map((m) => ({ ...m, isMember: false })),
    ].sort((a, b) => a.name.localeCompare(b.name));

    const counts = { good: 0, neutral: 0, bad: 0 };
    for (const e of entryRows) counts[e.sentiment]++;

    return c.json<BoardDto>({
      team: { id: sprint.teamId, name: teamName, role },
      sprint: toSprintDto(sprint, counts),
      people,
      entries: entryRows.map(toEntryDto),
      links: linkRows.map(toLinkDto),
    });
  })

  .patch("/:sprintId", async (c) => {
    const { db, user } = c.var;
    const { sprint, role } = await requireSprint(db, c.req.param("sprintId"), user.id);
    assertAdmin(role);
    const input = await parseBody(c, updateSprintSchema);
    const next = {
      ...sprint,
      name: input.name ?? sprint.name,
      startDate: input.startDate ?? sprint.startDate,
      weeks: input.weeks ?? sprint.weeks,
    };

    if (next.startDate !== sprint.startDate || next.weeks !== sprint.weeks) {
      const siblings = await db.select().from(sprints).where(eq(sprints.teamId, sprint.teamId));
      assertNoOverlap(next, siblings);
      // Shrinking or moving a sprint must not strand existing entries.
      const days = new Set(sprintDays(next.startDate, next.weeks));
      const own = await db
        .select({ startDate: entries.startDate, endDate: entries.endDate })
        .from(entries)
        .where(eq(entries.sprintId, sprint.id));
      if (own.some((e) => !days.has(e.startDate) || !days.has(e.endDate))) {
        throw conflict("Some entries would fall outside the new dates. Move them first.");
      }
    }
    const saved = await updateSprintSafely(
      db,
      next,
      sprintEndDate(next.startDate, next.weeks),
      sprint,
    );
    if (!saved)
      throw conflict("The sprint changed while you were editing it. Reload and try again.");
    const counts = { good: 0, neutral: 0, bad: 0 };
    const tallies = await db
      .select({ sentiment: entries.sentiment, n: count() })
      .from(entries)
      .where(eq(entries.sprintId, sprint.id))
      .groupBy(entries.sentiment);
    for (const t of tallies) counts[t.sentiment] = t.n;
    return c.json<SprintDto>(toSprintDto(next, counts));
  })

  .delete("/:sprintId", async (c) => {
    const { db, user } = c.var;
    const { sprint, role } = await requireSprint(db, c.req.param("sprintId"), user.id);
    assertAdmin(role);
    await db.delete(sprints).where(eq(sprints.id, sprint.id));
    return c.body(null, 204);
  })

  .post("/:sprintId/entries", async (c) => {
    const { db, user } = c.var;
    const { sprint } = await requireSprint(db, c.req.param("sprintId"), user.id);
    const input = await parseBody(c, createEntrySchema);
    assertEntryDates(sprint, input.startDate, input.endDate);

    const now = Date.now();
    const row = {
      id: newId(),
      sprintId: sprint.id,
      authorId: user.id,
      ...input,
      createdAt: now,
      updatedAt: now,
    };
    if (!(await insertEntryInSprint(db, row, sprint))) {
      throw conflict("The sprint's dates just changed. Reload and try again.");
    }
    return c.json<EntryDto>(toEntryDto(row), 201);
  })

  .post("/:sprintId/links", async (c) => {
    const { db, user } = c.var;
    const { sprint } = await requireSprint(db, c.req.param("sprintId"), user.id);
    const { fromEntryId, toEntryId } = await parseBody(c, createLinkSchema);

    const pair = await db
      .select({ id: entries.id, authorId: entries.authorId })
      .from(entries)
      .where(and(eq(entries.sprintId, sprint.id), inArray(entries.id, [fromEntryId, toEntryId])));
    const from = pair.find((e) => e.id === fromEntryId);
    if (!from || !pair.some((e) => e.id === toEntryId)) throw notFound("Entry");
    if (from.authorId !== user.id) throw forbidden("Arrows start from your own entries");

    // Either direction counts: A→B plus B→A between the same pair is noise.
    const existing = await db
      .select({ id: links.id })
      .from(links)
      .where(
        and(
          inArray(links.fromEntryId, [fromEntryId, toEntryId]),
          inArray(links.toEntryId, [fromEntryId, toEntryId]),
        ),
      )
      .get();
    if (existing) throw conflict("These entries are already linked");

    const row = {
      id: newId(),
      sprintId: sprint.id,
      fromEntryId,
      toEntryId,
      createdBy: user.id,
      createdAt: Date.now(),
    };
    try {
      await db.insert(links).values(row);
    } catch (error) {
      // Lost a race with a concurrent request for the same pair.
      if (isUniqueViolation(error)) throw conflict("These entries are already linked");
      throw error;
    }
    return c.json<LinkDto>(toLinkDto(row), 201);
  });
