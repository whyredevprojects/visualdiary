import { and, count, desc, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { SentimentCounts, SprintDto, TeamDetailDto } from "../../shared/api-types";
import { sprintEndDate } from "../../shared/dates";
import {
  createSprintSchema,
  createTeamSchema,
  updateMemberSchema,
  updateTeamSchema,
} from "../../shared/schemas";
import { assertAdmin, requireMembership } from "../access";
import type { Database } from "../db/client";
import { entries, sprints, teamMembers, teams, users } from "../db/schema";
import { toSprintDto } from "../dto";
import type { AppEnv } from "../env";
import {
  insertSprintWithoutOverlap,
  removeMemberKeepingAnAdmin,
  setRoleKeepingAnAdmin,
} from "../guarded-writes";
import { conflict, notFound } from "../lib/errors";
import { newId, randomToken } from "../lib/ids";
import { parseBody } from "../lib/validation";
import { requireUser } from "../middleware";
import { assertNoOverlap } from "../sprint-rules";

async function loadTeamDetail(
  db: Database,
  teamId: string,
  userId: string,
): Promise<TeamDetailDto> {
  const team = await requireMembership(db, teamId, userId);
  const members = await db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      role: teamMembers.role,
      joinedAt: teamMembers.joinedAt,
    })
    .from(teamMembers)
    .innerJoin(users, eq(users.id, teamMembers.userId))
    .where(eq(teamMembers.teamId, teamId))
    .orderBy(users.name);
  return {
    id: team.id,
    name: team.name,
    role: team.role,
    inviteCode: team.role === "admin" ? team.inviteCode : null,
    members,
  };
}

async function countAdmins(db: Database, teamId: string): Promise<number> {
  const row = await db
    .select({ n: count() })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.role, "admin")))
    .get();
  return row?.n ?? 0;
}

async function requireMember(db: Database, teamId: string, userId: string) {
  const member = await db
    .select()
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, teamId), eq(teamMembers.userId, userId)))
    .get();
  if (!member) throw notFound("Member");
  return member;
}

export const teamRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .post("/", async (c) => {
    const { name } = await parseBody(c, createTeamSchema);
    const { db, user } = c.var;
    const id = newId();
    const now = Date.now();
    await db.batch([
      db.insert(teams).values({ id, name, inviteCode: randomToken(16), createdAt: now }),
      db.insert(teamMembers).values({ teamId: id, userId: user.id, role: "admin", joinedAt: now }),
    ]);
    return c.json<TeamDetailDto>(await loadTeamDetail(db, id, user.id), 201);
  })

  .get("/:teamId", async (c) =>
    c.json<TeamDetailDto>(await loadTeamDetail(c.var.db, c.req.param("teamId"), c.var.user.id)),
  )

  .patch("/:teamId", async (c) => {
    const { db, user } = c.var;
    const teamId = c.req.param("teamId");
    assertAdmin((await requireMembership(db, teamId, user.id)).role);
    const { name } = await parseBody(c, updateTeamSchema);
    await db.update(teams).set({ name }).where(eq(teams.id, teamId));
    return c.json<TeamDetailDto>(await loadTeamDetail(db, teamId, user.id));
  })

  .delete("/:teamId", async (c) => {
    const { db, user } = c.var;
    const teamId = c.req.param("teamId");
    assertAdmin((await requireMembership(db, teamId, user.id)).role);
    await db.delete(teams).where(eq(teams.id, teamId));
    return c.body(null, 204);
  })

  .post("/:teamId/invite-code", async (c) => {
    const { db, user } = c.var;
    const teamId = c.req.param("teamId");
    assertAdmin((await requireMembership(db, teamId, user.id)).role);
    await db
      .update(teams)
      .set({ inviteCode: randomToken(16) })
      .where(eq(teams.id, teamId));
    return c.json<TeamDetailDto>(await loadTeamDetail(db, teamId, user.id));
  })

  .patch("/:teamId/members/:userId", async (c) => {
    const { db, user } = c.var;
    const teamId = c.req.param("teamId");
    const targetId = c.req.param("userId");
    assertAdmin((await requireMembership(db, teamId, user.id)).role);
    const { role } = await parseBody(c, updateMemberSchema);
    const target = await requireMember(db, teamId, targetId);
    if (target.role === "admin" && role !== "admin" && (await countAdmins(db, teamId)) <= 1) {
      throw conflict("A team needs at least one admin");
    }
    if (!(await setRoleKeepingAnAdmin(db, teamId, targetId, role))) {
      throw conflict("A team needs at least one admin");
    }
    return c.json<TeamDetailDto>(await loadTeamDetail(db, teamId, user.id));
  })

  /** Admins remove members; anyone can remove themselves (leave). */
  .delete("/:teamId/members/:userId", async (c) => {
    const { db, user } = c.var;
    const teamId = c.req.param("teamId");
    const targetId = c.req.param("userId");
    const me = await requireMembership(db, teamId, user.id);
    if (targetId !== user.id) assertAdmin(me.role);
    const target = await requireMember(db, teamId, targetId);
    if (target.role === "admin" && (await countAdmins(db, teamId)) <= 1) {
      throw conflict(
        "A team needs at least one admin. Promote someone else first, or delete the team.",
      );
    }
    // A removed member must not be able to walk back in with the link they
    // already have, so removal by an admin also replaces it, atomically.
    const newCode = targetId !== user.id ? randomToken(16) : undefined;
    if (!(await removeMemberKeepingAnAdmin(db, teamId, targetId, newCode))) {
      throw conflict("A team needs at least one admin");
    }
    return c.body(null, 204);
  })

  .get("/:teamId/sprints", async (c) => {
    const { db, user } = c.var;
    const teamId = c.req.param("teamId");
    await requireMembership(db, teamId, user.id);
    const rows = await db
      .select()
      .from(sprints)
      .where(eq(sprints.teamId, teamId))
      .orderBy(desc(sprints.startDate));

    const countsBySprint = new Map<string, SentimentCounts>();
    if (rows.length > 0) {
      // A join rather than `sprint_id IN (…)`: D1 caps bound parameters at
      // 100, and long-lived teams have more sprints than that.
      const tallies = await db
        .select({ sprintId: entries.sprintId, sentiment: entries.sentiment, n: count() })
        .from(entries)
        .innerJoin(sprints, eq(sprints.id, entries.sprintId))
        .where(eq(sprints.teamId, teamId))
        .groupBy(entries.sprintId, entries.sentiment);
      for (const t of tallies) {
        const counts = countsBySprint.get(t.sprintId) ?? { good: 0, neutral: 0, bad: 0 };
        counts[t.sentiment] = t.n;
        countsBySprint.set(t.sprintId, counts);
      }
    }
    return c.json<SprintDto[]>(rows.map((r) => toSprintDto(r, countsBySprint.get(r.id))));
  })

  .post("/:teamId/sprints", async (c) => {
    const { db, user } = c.var;
    const teamId = c.req.param("teamId");
    assertAdmin((await requireMembership(db, teamId, user.id)).role);
    const input = await parseBody(c, createSprintSchema);
    const existing = await db.select().from(sprints).where(eq(sprints.teamId, teamId));
    assertNoOverlap(input, existing);

    const row = { id: newId(), teamId, ...input, createdAt: Date.now() };
    if (!(await insertSprintWithoutOverlap(db, row, sprintEndDate(row.startDate, row.weeks)))) {
      throw conflict("This sprint overlaps another sprint in the team");
    }
    return c.json<SprintDto>(toSprintDto(row), 201);
  });
