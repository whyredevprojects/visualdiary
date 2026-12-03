/**
 * Tags: list, create, rename, recolour, reorder, archive, merge. The foundation implemented the list because the
 * Now screen's chips need it; keep its contract (TagDto[]) when extending.
 *
 * Mounted at /api/tags in app.ts. See src/shared/api/stats.ts for the
 * endpoint list. Rules (concept §3 "Tags"):
 * - colours are the six tag tokens, icons come from TAG_ICONS;
 * - names are unique per user (case-insensitive, archived tags included);
 * - Lunch is built in: it can be renamed, recoloured and given another
 *   icon, but never archived or merged away (other tags may merge into it);
 * - merging A into B repoints A's absences, shortfalls and allowances to B
 *   in one batch, then marks A merged and archived. Merged tags disappear
 *   from every list; their rows now belong to B.
 */

import { HttpError } from "@workspace/accounts/app";
import { addDays } from "@workspace/dates";
import { and, asc, eq, isNull, max } from "drizzle-orm";
import { Hono } from "hono";
import type { TagDto } from "../../shared/api";
import type { TagUsageDto } from "../../shared/api/stats";
import { workDateOf } from "../../shared/domain";
import {
  createTagInput,
  mergeTagInput,
  reorderTagsInput,
  updateTagInput,
} from "../../shared/schemas/stats";
import { tagUsage } from "../../shared/stats/aggregate";
import { ALL_TIME_MAX_DAYS, laterDate } from "../../shared/stats/ranges";
import { userContext } from "../context";
import type { Database } from "../db/client";
import { absences, allowances, type TagRow, tags, workDays } from "../db/schema";
import type { AppEnv } from "../env";
import { newId } from "../lib/ids";
import { parseBody } from "../lib/validation";
import { requireUser } from "../middleware";
import { ensureSettings, readSettings } from "../settings";
import { loadStatDays } from "./stats";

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

/** The user's tags that still exist (not merged away), in display order. */
async function liveTags(db: Database, userId: string): Promise<TagRow[]> {
  return db
    .select()
    .from(tags)
    .where(and(eq(tags.userId, userId), isNull(tags.mergedInto)))
    .orderBy(asc(tags.sortOrder), asc(tags.createdAt))
    .all();
}

async function findTag(db: Database, userId: string, id: string): Promise<TagRow> {
  const row = await db
    .select()
    .from(tags)
    .where(and(eq(tags.userId, userId), eq(tags.id, id), isNull(tags.mergedInto)))
    .get();
  if (!row) throw new HttpError(404, "not_found", "That tag doesn't exist");
  return row;
}

const sameName = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;

function assertNameFree(rows: readonly TagRow[], name: string, exceptId: string | null): void {
  const clash = rows.find((r) => r.id !== exceptId && sameName(r.name, name));
  if (clash) {
    const hint = clash.archivedAt !== null ? " (it's archived: unarchive it instead)" : "";
    throw new HttpError(409, "name_taken", `There's already a tag called ${clash.name}${hint}`, {
      name: "Already used",
    });
  }
}

export const tagRoutes = new Hono<AppEnv>()
  .use(requireUser)

  // All tags, archived included (history and stats still name them), in display order.
  .get("/", async (c) => {
    const { db, user } = c.var;
    await readSettings(db, user.id, c.req.raw);
    return c.json<TagDto[]>((await liveTags(db, user.id)).map(toTagDto));
  })

  // Use count and all-time lost time per tag.
  .get("/usage", async (c) => {
    const { ctx } = await userContext(c);
    const now = Date.now();
    const today = workDateOf(now, ctx.timeZone, ctx.rolloverHour);
    const floor = addDays(today, 1 - ALL_TIME_MAX_DAYS);
    const from = laterDate(ctx.trackingSince, floor);
    const days = from <= today ? await loadStatDays(c.var.db, ctx, from, today, now) : [];
    const usage = tagUsage(days, { today, now, trackingSince: ctx.trackingSince });
    // Rows that point at a merged tag can't exist (merges repoint them), but stay safe.
    const ids = new Set((await liveTags(c.var.db, ctx.userId)).map((t) => t.id));
    return c.json<TagUsageDto[]>(usage.filter((u) => ids.has(u.tagId)));
  })

  .post("/", async (c) => {
    const { db, user } = c.var;
    const input = await parseBody(c, createTagInput);
    await ensureSettings(db, user.id, c.req.raw);
    const rows = await liveTags(db, user.id);
    assertNameFree(rows, input.name, null);
    const last = await db
      .select({ value: max(tags.sortOrder) })
      .from(tags)
      .where(eq(tags.userId, user.id))
      .get();
    const now = Date.now();
    const row: TagRow = {
      id: newId(),
      userId: user.id,
      name: input.name,
      color: input.color,
      icon: input.icon,
      builtin: null,
      sortOrder: (last?.value ?? -1) + 1,
      archivedAt: null,
      mergedInto: null,
      createdAt: now,
      updatedAt: now,
    };
    await db.insert(tags).values(row);
    return c.json<TagDto>(toTagDto(row), 201);
  })

  // Every active tag id in the new order; tags not named keep their order after them.
  .put("/order", async (c) => {
    const { db, user } = c.var;
    const { ids } = await parseBody(c, reorderTagsInput);
    const rows = await liveTags(db, user.id);
    const known = new Set(rows.map((r) => r.id));
    if (new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
      throw new HttpError(400, "bad_request", "Unknown or repeated tag in the order", {
        ids: "Unknown or repeated tag",
      });
    }
    const ordered = [...ids, ...rows.map((r) => r.id).filter((id) => !ids.includes(id))];
    const now = Date.now();
    const updates = ordered.map((id, i) =>
      db
        .update(tags)
        .set({ sortOrder: i, updatedAt: now })
        .where(and(eq(tags.userId, user.id), eq(tags.id, id))),
    );
    const [first, ...rest] = updates;
    if (first) await db.batch([first, ...rest]);
    return c.json<TagDto[]>((await liveTags(db, user.id)).map(toTagDto));
  })

  .patch("/:id", async (c) => {
    const { db, user } = c.var;
    const input = await parseBody(c, updateTagInput);
    const row = await findTag(db, user.id, c.req.param("id"));
    if (input.name !== undefined) assertNameFree(await liveTags(db, user.id), input.name, row.id);
    if (input.archived === true && row.builtin === "lunch") {
      throw new HttpError(409, "builtin", "Lunch is built in and can't be archived");
    }
    const now = Date.now();
    const next: TagRow = {
      ...row,
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.color !== undefined ? { color: input.color } : {}),
      ...(input.icon !== undefined ? { icon: input.icon } : {}),
      ...(input.archived !== undefined
        ? { archivedAt: input.archived ? (row.archivedAt ?? now) : null }
        : {}),
      updatedAt: now,
    };
    await db
      .update(tags)
      .set({
        name: next.name,
        color: next.color,
        icon: next.icon,
        archivedAt: next.archivedAt,
        updatedAt: now,
      })
      .where(and(eq(tags.userId, user.id), eq(tags.id, row.id)));
    return c.json<TagDto>(toTagDto(next));
  })

  .post("/:id/merge", async (c) => {
    const { db, user } = c.var;
    const { into } = await parseBody(c, mergeTagInput);
    const source = await findTag(db, user.id, c.req.param("id"));
    if (source.builtin === "lunch") {
      throw new HttpError(409, "builtin", "Lunch is built in and can't be merged away");
    }
    if (into === source.id) {
      throw new HttpError(400, "bad_request", "Pick a different tag to merge into", {
        into: "Pick a different tag",
      });
    }
    const target = await findTag(db, user.id, into);
    const now = Date.now();
    await db.batch([
      db
        .update(absences)
        .set({ tagId: target.id, updatedAt: now })
        .where(and(eq(absences.userId, user.id), eq(absences.tagId, source.id))),
      db
        .update(workDays)
        .set({ shortfallTagId: target.id, updatedAt: now })
        .where(and(eq(workDays.userId, user.id), eq(workDays.shortfallTagId, source.id))),
      db
        .update(allowances)
        .set({ tagId: target.id, updatedAt: now })
        .where(and(eq(allowances.userId, user.id), eq(allowances.tagId, source.id))),
      db
        .update(tags)
        .set({ mergedInto: target.id, archivedAt: source.archivedAt ?? now, updatedAt: now })
        .where(and(eq(tags.userId, user.id), eq(tags.id, source.id))),
    ]);
    return c.json<TagDto[]>((await liveTags(db, user.id)).map(toTagDto));
  });
