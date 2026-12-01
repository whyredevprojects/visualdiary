/**
 * Journal search across entries and jottings. GET /entries/search keeps its
 * EntryDto[] shape for older clients; this returns the union the Journal
 * renders.
 */

import { type AnyColumn, and, desc, eq, or, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { SearchResultDto } from "../../shared/api";
import { entries, jottings } from "../db/schema";
import { toEntryDto, toJottingDto } from "../dto";
import type { AppEnv } from "../env";
import { parseValue } from "../lib/validation";
import { requireUser } from "../middleware";
import { likePattern, SEARCH_LIMIT, searchQuery } from "./entries";

/**
 * Newest date first. Within a date: the evening entry, then the day's
 * jottings latest first, then the morning entry (the day read backwards).
 */
function rank(r: SearchResultDto): [string, number, number] {
  if (r.kind === "jotting") return [r.jotting.date, 1, r.jotting.occurredAt];
  return [r.entry.date, r.entry.type === "evening" ? 2 : 0, 0];
}

export function compareResults(a: SearchResultDto, b: SearchResultDto): number {
  const [da, ka, ta] = rank(a);
  const [db, kb, tb] = rank(b);
  if (da !== db) return da < db ? 1 : -1;
  if (ka !== kb) return kb - ka;
  return tb - ta;
}

export const searchRoutes = new Hono<AppEnv>().use(requireUser).get("/", async (c) => {
  const { db, user } = c.var;
  const q = parseValue(searchQuery, c.req.query("q") ?? "");
  const pattern = likePattern(q);
  const like = (col: AnyColumn) => sql`${col} like ${pattern} escape '\\'`;
  const [entryRows, jottingRows] = await Promise.all([
    db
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
      .all(),
    db
      .select()
      .from(jottings)
      .where(and(eq(jottings.userId, user.id), like(jottings.text)))
      .orderBy(desc(jottings.date), desc(jottings.occurredAt))
      .limit(SEARCH_LIMIT)
      .all(),
  ]);
  const results: SearchResultDto[] = [
    ...entryRows.map((e) => ({ kind: "entry" as const, entry: toEntryDto(e) })),
    ...jottingRows.map((j) => ({ kind: "jotting" as const, jotting: toJottingDto(j) })),
  ];
  return c.json<SearchResultDto[]>(results.sort(compareResults).slice(0, SEARCH_LIMIT));
});
