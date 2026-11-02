import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { requireRemovableLink } from "../access";
import { links } from "../db/schema";
import type { AppEnv } from "../env";
import { requireUser } from "../middleware";

export const linkRoutes = new Hono<AppEnv>()
  .use(requireUser)

  /** The author of either end may remove an arrow. */
  .delete("/:linkId", async (c) => {
    const { db, user } = c.var;
    const link = await requireRemovableLink(db, c.req.param("linkId"), user.id);
    await db.delete(links).where(eq(links.id, link.id));
    return c.body(null, 204);
  });
