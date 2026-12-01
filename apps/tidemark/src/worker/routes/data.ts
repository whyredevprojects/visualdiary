import { asc, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { EntryDto, JottingDto, ReviewDto } from "../../shared/api";
import { localDate, weekdayName } from "../../shared/dates";
import { PROMPTS } from "../../shared/domain";
import { periodLabel } from "../../shared/periods";
import { experimentDtos, toMemoryDto } from "../coach/ledger";
import { toNoteDto } from "../coach/service";
import { usageMonth } from "../coach/state";
import type { Database } from "../db/client";
import {
  coachCredentials,
  coachNotes,
  entries,
  experimentCheckins,
  experiments,
  jottings,
  memories,
  nudgeLog,
  pushSubscriptions,
  reviewSkips,
  reviews,
  safetyEvents,
  settings,
  talkToSuggestions,
  themes,
} from "../db/schema";
import { toEntryDto, toJottingDto, toReviewDto } from "../dto";
import type { AppEnv } from "../env";
import { parseValue } from "../lib/validation";
import { requireUser } from "../middleware";
import { ensureSettings, toSettingsDto } from "../settings";
import { pastUsage } from "./coach";

const formatSchema = z.enum(["json", "markdown"]).default("json");

const OUTCOME_LABEL = { held: "Held to it", partly: "Partly", not: "Not today" } as const;

function section(title: string, text: string): string {
  return text.trim() ? `**${title}**\n\n${text.trim()}\n` : "";
}

/** "- 14:05 text", continuation lines indented under the bullet. */
function jottingLine(j: JottingDto): string {
  return `- ${j.localTime} ${j.text.trim().replace(/\r?\n/g, "\n  ")}`;
}

export function entriesToMarkdown(
  list: readonly EntryDto[],
  reviewList: readonly ReviewDto[],
  jottingList: readonly JottingDto[] = [],
): string {
  const out: string[] = ["# Tidemark journal", ""];
  if (list.length > 0 || jottingList.length > 0) out.push("## Days", "");
  const byDate = new Map<string, EntryDto[]>();
  for (const e of list) byDate.set(e.date, [...(byDate.get(e.date) ?? []), e]);
  const jottingsByDate = new Map<string, JottingDto[]>();
  for (const j of jottingList) {
    jottingsByDate.set(j.date, [...(jottingsByDate.get(j.date) ?? []), j]);
    if (!byDate.has(j.date)) byDate.set(j.date, []);
  }
  for (const [date, dayEntries] of [...byDate].sort(([a], [b]) => (a < b ? 1 : -1))) {
    out.push(`### ${weekdayName(date)} ${date}`, "");
    const dayJottings = [...(jottingsByDate.get(date) ?? [])].sort(
      (a, b) => a.occurredAt - b.occurredAt,
    );
    const entry = (e: EntryDto) => {
      const later = e.backfilled ? " (written later)" : "";
      const draft = e.status === "draft" ? " (draft)" : "";
      out.push(`#### ${e.type === "morning" ? "Morning" : "Evening"}${later}${draft}`, "");
      const prompts = e.type === "evening" ? PROMPTS.evening : PROMPTS.morningFull;
      if (e.type === "morning" && e.form === "short") {
        out.push(section("Today's intention", e.doDifferently));
      } else {
        out.push(
          section(prompts.wentWell, e.wentWell),
          section(prompts.didntGo, e.didntGo),
          section(prompts.doDifferently, e.doDifferently),
        );
      }
      if (e.intentionOutcome) out.push(`Intention: ${OUTCOME_LABEL[e.intentionOutcome]}\n`);
      if (e.feel !== null) out.push(`How the day felt: ${e.feel} of 5\n`);
    };
    // The day in order: morning, what was jotted during it, evening.
    for (const e of dayEntries.filter((x) => x.type === "morning")) entry(e);
    if (dayJottings.length > 0) {
      out.push("#### Jottings", "", ...dayJottings.map(jottingLine), "");
    }
    for (const e of dayEntries.filter((x) => x.type === "evening")) entry(e);
  }
  for (const type of ["week", "month"] as const) {
    const items = reviewList.filter((r) => r.periodType === type);
    if (items.length === 0) continue;
    out.push(type === "week" ? "## Weekly reviews" : "## Monthly reviews", "");
    for (const r of [...items].sort((a, b) => (a.periodKey < b.periodKey ? 1 : -1))) {
      out.push(`### ${periodLabel(type, r.periodKey)} (${r.periodKey})`, "");
      PROMPTS[type].forEach((prompt, i) => {
        out.push(section(prompt, r.answers[i] ?? ""));
      });
    }
  }
  return `${out
    .filter((l, i, a) => !(l === "" && a[i - 1] === ""))
    .join("\n")
    .trim()}\n`;
}

/**
 * Every Tidemark row for the user; the shared account is untouched. The
 * current month's coach spend ledger stays (see pastUsage): counts, not
 * content, and it keeps the monthly ceiling from resetting.
 */
export async function deleteAllData(db: Database, userId: string): Promise<void> {
  const s = await db
    .select({ timeZone: settings.timeZone })
    .from(settings)
    .where(eq(settings.userId, userId))
    .get();
  const currentMonth = usageMonth(s?.timeZone ?? "UTC");
  await db.batch([
    db.delete(experimentCheckins).where(eq(experimentCheckins.userId, userId)),
    db.delete(experiments).where(eq(experiments.userId, userId)),
    db.delete(coachNotes).where(eq(coachNotes.userId, userId)),
    db.delete(memories).where(eq(memories.userId, userId)),
    db.delete(themes).where(eq(themes.userId, userId)),
    db.delete(talkToSuggestions).where(eq(talkToSuggestions.userId, userId)),
    db.delete(safetyEvents).where(eq(safetyEvents.userId, userId)),
    pastUsage(db, userId, currentMonth),
    db.delete(coachCredentials).where(eq(coachCredentials.userId, userId)),
    db.delete(nudgeLog).where(eq(nudgeLog.userId, userId)),
    db.delete(pushSubscriptions).where(eq(pushSubscriptions.userId, userId)),
    db.delete(reviewSkips).where(eq(reviewSkips.userId, userId)),
    db.delete(reviews).where(eq(reviews.userId, userId)),
    db.delete(jottings).where(eq(jottings.userId, userId)),
    db.delete(entries).where(eq(entries.userId, userId)),
    db.delete(settings).where(eq(settings.userId, userId)),
  ]);
}

export const exportRoutes = new Hono<AppEnv>().use(requireUser).get("/", async (c) => {
  const { db, user } = c.var;
  const format = parseValue(formatSchema, c.req.query("format"));
  const s = await ensureSettings(db, user.id, c.req.raw);
  const [entryRows, reviewRows, jottingRows] = await Promise.all([
    db.select().from(entries).where(eq(entries.userId, user.id)).orderBy(asc(entries.date)).all(),
    db
      .select()
      .from(reviews)
      .where(eq(reviews.userId, user.id))
      .orderBy(asc(reviews.periodKey))
      .all(),
    db
      .select()
      .from(jottings)
      .where(eq(jottings.userId, user.id))
      .orderBy(asc(jottings.date), asc(jottings.occurredAt))
      .all(),
  ]);
  const entryList = entryRows.map(toEntryDto);
  const reviewList = reviewRows.map(toReviewDto);
  const jottingList = jottingRows.map(toJottingDto);
  const stamp = localDate(Date.now(), s.timeZone);
  c.header("Cache-Control", "no-store");

  if (format === "markdown") {
    c.header("Content-Type", "text/markdown; charset=utf-8");
    c.header("Content-Disposition", `attachment; filename="tidemark-${stamp}.md"`);
    return c.body(entriesToMarkdown(entryList, reviewList, jottingList));
  }

  const [experimentList, noteRows, memoryRows] = await Promise.all([
    experimentDtos(db, user.id),
    db.select().from(coachNotes).where(eq(coachNotes.userId, user.id)).all(),
    db.select().from(memories).where(eq(memories.userId, user.id)).all(),
  ]);
  c.header("Content-Disposition", `attachment; filename="tidemark-${stamp}.json"`);
  return c.json({
    format: "tidemark-export",
    // 2: adds `jottings`.
    version: 2,
    exportedAt: Date.now(),
    account: { email: user.email, name: user.name },
    settings: toSettingsDto(s),
    entries: entryList,
    jottings: jottingList,
    reviews: reviewList,
    experiments: experimentList,
    coach: {
      notes: noteRows.filter((n) => n.status === "ok").map(toNoteDto),
      memories: memoryRows.map(toMemoryDto),
    },
  });
});

export const dataRoutes = new Hono<AppEnv>().use(requireUser).delete("/", async (c) => {
  const { db, user } = c.var;
  await deleteAllData(db, user.id);
  return c.body(null, 204);
});
