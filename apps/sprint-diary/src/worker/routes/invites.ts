import { notFound } from "@workspace/accounts/server";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { InvitePreviewDto } from "../../shared/api-types";
import type { Database } from "../db/client";
import { teamMembers, teams } from "../db/schema";
import type { AppEnv } from "../env";
import { acceptInvite } from "../guarded-writes";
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
    const code = c.req.param("code");
    // Guarded insert: only joins while the code is still current.
    if (!(await acceptInvite(db, code, user.id, Date.now()))) throw notFound("Invite");
    const invite = await preview(db, code, user.id);
    return c.json<InvitePreviewDto>({ ...invite, alreadyMember: true });
  });
