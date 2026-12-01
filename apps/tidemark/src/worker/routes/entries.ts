import { badRequest } from "@workspace/accounts/server";
import { type AnyColumn, and, desc, eq, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { EntryDto } from "../../shared/api";
import { diffDays } from "../../shared/dates";
import { LIMITS } from "../../shared/domain";
import { entries } from "../db/schema";
import { toEntryDto } from "../dto";
import type { AppEnv } from "../env";
import { entriesBetween, parseDateParam } from "../journal";
import { parseValue } from "../lib/validation";
import { requireUser } from "../middleware";

export const MAX_RANGE_DAYS = 400;
export const SEARCH_LIMIT = 50;

export const searchQuery = z
  .string()
  .trim()
  .min(1, "Type something to search for")
  .max(LIMITS.searchQueryMax);

/** Escapes LIKE wildcards so a search for "50%" means the literal text. */
export function likePattern(q: string): string {
  return `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
}

export const entryRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/", async (c) => {
    const { db, user } = c.var;
    const from = parseDateParam(c.req.query("from"));
    const to = parseDateParam(c.req.query("to"));
    if (from > to) throw badRequest("`from` must not be after `to`", { from: "After `to`" });
    if (diffDays(from, to) + 1 > MAX_RANGE_DAYS) {
      throw badRequest(`At most ${MAX_RANGE_DAYS} days at a time`, { to: "Range too long" });
    }
    const rows = await entriesBetween(db, user.id, from, to);
    return c.json<EntryDto[]>(rows.map(toEntryDto));
  })

  .get("/search", async (c) => {
    const { db, user } = c.var;
    const q = parseValue(searchQuery, c.req.query("q") ?? "");
    const pattern = likePattern(q);
    const like = (col: AnyColumn) => sql`${col} like ${pattern} escape '\\'`;
    const rows = await db
      .select()
      .from(entries)
      .where(
        and(
          eq(entries.userId, user.id),
          or(like(entries.wentWell), like(entries.didntGo), like(entries.doDifferently)),
        ),
      )
      .orderBy(desc(entries.date), desc(entries.type))
      .limit(SEARCH_LIMIT)
      .all();
    return c.json<EntryDto[]>(rows.map(toEntryDto));
  });
