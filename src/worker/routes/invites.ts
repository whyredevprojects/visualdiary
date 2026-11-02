import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { InvitePreviewDto } from "../../shared/api-types";
import type { Database } from "../db/client";
import { teamMembers, teams } from "../db/schema";
import type { AppEnv } from "../env";
import { notFound } from "../lib/errors";
import { requireUser } from "../middleware";

async function preview(db: Database, code: string, userId: string): Promise<InvitePreviewDto> {
  const team = await db
    .select({ id: teams.id, name: teams.name })
    .from(teams)
    .where(eq(teams.inviteCode, code))
    .get();
  if (!team) throw notFound("Invite");
  const membership = await db
    .select({ role: teamMembers.role })
    .from(teamMembers)
    .where(and(eq(teamMembers.teamId, team.id), eq(teamMembers.userId, userId)))
    .get();
  return { teamId: team.id, teamName: team.name, alreadyMember: membership !== undefined };
}

export const inviteRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/:code", async (c) =>
    c.json<InvitePreviewDto>(await preview(c.var.db, c.req.param("code"), c.var.user.id)),
  )

  .post("/:code/accept", async (c) => {
    const { db, user } = c.var;
    const invite = await preview(db, c.req.param("code"), user.id);
    if (!invite.alreadyMember) {
      await db
        .insert(teamMembers)
        .values({ teamId: invite.teamId, userId: user.id, role: "member", joinedAt: Date.now() })
        .onConflictDoNothing();
    }
    return c.json<InvitePreviewDto>({ ...invite, alreadyMember: true });
  });
