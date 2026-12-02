/**
 * Tags: list, create, rename, recolour, reorder, archive, merge. OWNED BY
 * THE `stats_tags` SLICE. The foundation implemented the list because the
 * Now screen's chips need it; keep its contract (TagDto[]) when extending.
 *
 * Mounted at /api/tags in app.ts.
 */

import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { TagDto } from "../../shared/api";
import { type TagRow, tags } from "../db/schema";
import type { AppEnv } from "../env";
import { requireUser } from "../middleware";
import { ensureSettings } from "../settings";

export function toTagDto(row: TagRow): TagDto {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    icon: row.icon,
    builtin: row.builtin ?? null,
    sortOrder: row.sortOrder,
    archived: row.archivedAt !== null,
  };
}

export const tagRoutes = new Hono<AppEnv>()
  .use(requireUser)

  // All tags, archived included (history and stats still name them), in display order.
  .get("/", async (c) => {
    const { db, user } = c.var;
    await ensureSettings(db, user.id, c.req.raw);
    const rows = await db
      .select()
      .from(tags)
      .where(eq(tags.userId, user.id))
      .orderBy(asc(tags.sortOrder), asc(tags.createdAt))
      .all();
    return c.json<TagDto[]>(rows.filter((r) => r.mergedInto === null).map(toTagDto));
  });
