import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { entries, links, sprints, teamMembers } from "../db/schema";
import type { AppEnv } from "../env";
import { forbidden, notFound } from "../lib/errors";
import { requireUser } from "../middleware";

export const linkRoutes = new Hono<AppEnv>()
  .use(requireUser)

  /** The author of either end may remove an arrow. */
  .delete("/:linkId", async (c) => {
    const { db, user } = c.var;
    const row = await db
      .select({ link: links, fromAuthor: entries.authorId })
      .from(links)
      .innerJoin(entries, eq(entries.id, links.fromEntryId))
      .innerJoin(sprints, eq(sprints.id, links.sprintId))
      .innerJoin(
        teamMembers,
        and(eq(teamMembers.teamId, sprints.teamId), eq(teamMembers.userId, user.id)),
      )
      .where(eq(links.id, c.req.param("linkId")))
      .get();
    if (!row) throw notFound("Link");

    if (row.fromAuthor !== user.id) {
      const target = await db
        .select({ authorId: entries.authorId })
        .from(entries)
        .where(eq(entries.id, row.link.toEntryId))
        .get();
      if (target?.authorId !== user.id)
        throw forbidden("You can only remove arrows touching your entries");
    }
    await db.delete(links).where(eq(links.id, row.link.id));
    return c.body(null, 204);
  });
