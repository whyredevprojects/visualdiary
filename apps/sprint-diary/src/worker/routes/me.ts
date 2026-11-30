import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { MeDto } from "../../shared/api-types";
import { teamMembers, teams } from "../db/schema";
import type { AppEnv } from "../env";
import { requireUser } from "../middleware";

export const meRoutes = new Hono<AppEnv>().use(requireUser).get("/", async (c) => {
  const { db, user } = c.var;
  const rows = await db
    .select({ id: teams.id, name: teams.name, role: teamMembers.role })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(eq(teamMembers.userId, user.id))
    .orderBy(teams.name);
  return c.json<MeDto>({ user, teams: rows });
});
