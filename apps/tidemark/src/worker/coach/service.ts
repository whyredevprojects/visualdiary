/**
 * Generating a coach note (docs/tidemark/ai-coaching.md §2, §6.4, §7, §8):
 * resolve the target, build the context, dedupe, enforce limits, call the
 * model with at most one retry, normalise, store, then update the ledger.
 *
 * The entry itself is already saved when this runs, and nothing here can
 * change it.
 */

import { conflict, notFound } from "@workspace/accounts/server";
import { and, asc, between, count, desc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import type { z } from "zod";
import type { CoachNoteDto, CoachTarget } from "../../shared/api";
import type { CoachErrorKind, CoachOutput, SafetyLevel } from "../../shared/coach";
import {
  addDays,
  dayStart,
  type LocalDate,
  lastWorkingDayBefore,
  localDate,
  monthKeyOf,
  weekKeyOf,
} from "../../shared/dates";
import {
  COACH_MONTHLY_CEILING_CENTS,
  type CoachTouchpoint,
  REFLECTION_POINTS,
} from "../../shared/domain";
import { periodRange, weeksOfMonth } from "../../shared/periods";
import { matchesSafetyBackstop } from "../../shared/safety";
import type { RequestCoachNoteInput } from "../../shared/schemas";
import type { Database } from "../db/client";
import {
  type CoachCredentialRow,
  type CoachNoteRow,
  coachCalls,
  coachCredentials,
  coachNoteSources,
  coachNotes,
  coachUsage,
  type EntryRow,
  entries,
  type JottingRow,
  jottings,
  reviews,
  type SettingsRow,
  safetyEvents,
  talkToSuggestions,
} from "../db/schema";
import { parseAnswers } from "../dto";
import type { Env } from "../env";
import { jottingsBetween } from "../journal";
import { newId } from "../lib/ids";
import { parseWorkingDays, routineOf } from "../settings";
import { anthropicModel } from "./anthropic";
import {
  type CommonContext,
  type EntryText,
  type JottingDay,
  type JottingText,
  planJottingDays,
  planTodayJottings,
  RECENT_JOTTINGS_PER_DAY,
  renderEvening,
  renderMonthly,
  renderMorning,
  renderWeekly,
  WEEK_JOTTINGS_PER_DAY,
} from "./context";
import { CoachError, coachKindOf } from "./errors";
import { KeyVaultError, openKey } from "./key-vault";
import {
  activeThemes,
  coolingDown,
  experimentContext,
  freshMemories,
  mergeThemes,
  recentSuggestions,
  suggestionContext,
  themeContext,
  themeDates,
  writeMemory,
} from "./ledger";
import { estimateCostMicros, MODEL_FALLBACK, TIER_MODELS, TOUCHPOINTS, type Usage } from "./models";
import { type NormaliseContext, normalise, type RawOutput } from "./normalise";
import { PERSONA_AND_TASK } from "./persona";
import { PROMPT_VERSION } from "./prompts";
import {
  type CoachModel,
  type CoachModelFactory,
  CoachProviderError,
  coachModelFactory,
} from "./provider";
import { LOOSE, STRICT } from "./schemas";
import { centsOf, loadCredential, monthUsage, usageMonth } from "./state";

/** Thin input never reaches the model (§2.1). */
export const EVENING_MIN_CHARS = 80;
export const WEEKLY_MIN_ENTRIES = 3;
/**
 * Known limitation (§2.5): weekly memories come from weekly syntheses, so a
 * person whose weekly review is optional is usually too thin here.
 */
export const MONTHLY_MIN_MEMORIES = 2;
/** One automatic note per target plus two refreshes (§2.1). */
export const MAX_NOTES_PER_TARGET = 3;
/** Rolling 24-hour cap on provider calls per user (§2.1): every attempt counts, failed or not. */
export const DAILY_CALL_LIMIT = 8;
const CALL_LEDGER_KEEP_MS = 2 * 86_400_000;
const PENDING_STALE_MS = 2 * 60_000;
const RETRY_DELAY_MS = 2000;
const MAX_RETRY_AFTER_MS = 5000;
export const MALFORMED_RETRY_LINE =
  "Your previous reply did not match the required JSON shape. Return only the JSON object.";

/** Swappable for tests. */
export const coachRuntime = {
  sleep: (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  defaultFactory: ((apiKey: string) => anthropicModel(apiKey)) as CoachModelFactory,
};

export function modelFor(apiKey: string): CoachModel {
  return coachModelFactory(coachRuntime.defaultFactory)(apiKey);
}

const PAUSING: ReadonlySet<CoachErrorKind> = new Set([
  "invalid_key",
  "no_access",
  "no_credit",
  "spend_cap",
]);
/** While paused for these, automatic requests stop; a tap tries again (§7.5). */
const PAUSES_AUTOMATIC: ReadonlySet<CoachErrorKind> = new Set(["no_credit", "spend_cap"]);

export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/* ------------------------------------------------------------------------ */
/* Targets and DTOs                                                         */
/* ------------------------------------------------------------------------ */

export function targetKeyOf(target: CoachTarget): string {
  return target.kind === "entry"
    ? `${target.date}:${target.type}`
    : `${target.periodType}:${target.periodKey}`;
}

function targetOfRow(row: CoachNoteRow): CoachTarget {
  const [a = "", b = ""] = row.targetKey.split(":");
  if (row.targetKind === "entry") {
    return { kind: "entry", date: a, type: b === "evening" ? "evening" : "morning" };
  }
  return { kind: "review", periodType: a === "month" ? "month" : "week", periodKey: b };
}

function parseJson<T>(json: string | null, fallback: T): T {
  if (!json) return fallback;
  try {
    return JSON.parse(json) as T;
  } catch {
    return fallback;
  }
}

export function toNoteDto(row: CoachNoteRow): CoachNoteDto {
  return {
    id: row.id,
    target: targetOfRow(row),
    output: parseJson<CoachOutput>(row.output, {
      touchpoint: "evening",
      data: {
        reflection: "",
        pattern: null,
        question: null,
        experimentCheckins: [],
        experiment: null,
        talkTo: null,
        safety: { level: "none", note: null },
      },
    }),
    model: row.model,
    createdAt: row.createdAt,
    experimentIds: parseJson<Record<string, string>>(row.experimentIds, {}),
  };
}

/* ------------------------------------------------------------------------ */
/* Context building                                                         */
/* ------------------------------------------------------------------------ */

interface Prepared {
  touchpoint: CoachTouchpoint;
  targetDate: LocalDate;
  user: string;
  normalise: NormaliseContext;
  aliases: Record<string, string>;
  /** Too thin to be worth a call (§2.1). */
  thin: boolean;
  /** The person's own text, for the safety backstop. */
  ownText: string[];
  /** The entries, reviews and jottings whose text is in `user` (coach_note_sources). */
  sources: { entries: string[]; reviews: string[]; jottings: string[] };
}

/** D1 binds at most 100 parameters per statement; source rows take 4 each. */
const SOURCE_ROWS_PER_INSERT = 20;

function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

const jottingTextOf = (j: JottingRow): JottingText => ({
  id: j.id,
  date: j.date,
  localTime: j.localTime,
  text: j.text,
});

const textOf = (e: EntryRow): EntryText => ({
  date: e.date,
  type: e.type,
  wentWell: e.wentWell,
  didntGo: e.didntGo,
  doDifferently: e.doDifferently,
});

const hasAnyText = (e: EntryRow) => (e.wentWell + e.didntGo + e.doDifferently).trim().length > 0;

async function prepare(
  db: Database,
  userId: string,
  s: SettingsRow,
  cred: CoachCredentialRow,
  target: CoachTarget,
  regenerate: boolean,
  now: number,
): Promise<Prepared> {
  const tz = s.timeZone;
  const today = localDate(now, tz);
  const workingDays = parseWorkingDays(s.workingDays);
  const routine = routineOf(s);
  const optionalReflections = REFLECTION_POINTS.filter((p) => !routine[p]);
  const [themeRows, suggestionRows] = await Promise.all([
    activeThemes(db, userId, today),
    recentSuggestions(db, userId, now),
  ]);
  const visible = (rows: EntryRow[]) => rows.filter((r) => !r.private && hasAnyText(r));
  const loadEntries = async (from: LocalDate, to: LocalDate) =>
    visible(
      await db
        .select()
        .from(entries)
        .where(and(eq(entries.userId, userId), between(entries.date, from, to)))
        .orderBy(asc(entries.date), asc(entries.type))
        .all(),
    );

  const loadJottings = async (from: LocalDate, to: LocalDate) =>
    (await jottingsBetween(db, userId, from, to))
      .filter((j) => !j.private && j.text.trim())
      .map(jottingTextOf);

  let touchpoint: CoachTouchpoint;
  let targetDate: LocalDate;
  let experiments: Awaited<ReturnType<typeof experimentContext>>;
  let user: string;
  let thin = false;
  const dates = new Set<string>([today]);
  const ownText: string[] = [];
  const sourceEntries = new Set<string>();
  const sourceReviews = new Set<string>();
  const sourceJottings = new Set<string>();
  /** Records jottings that made it into the prompt; returns their text. */
  const recordJottings = (days: readonly (JottingDay | null)[]): string[] =>
    days.flatMap((d) =>
      (d?.shown ?? []).map((j) => {
        sourceJottings.add(j.id);
        dates.add(j.date);
        return j.text;
      }),
    );
  const common = (): CommonContext => ({
    today,
    feedbackStyle: "balanced",
    profile: cred.profile,
    experiments,
    themes: themeContext(themeRows, today),
    suggestions: suggestionContext(suggestionRows, tz),
    optionalReflections,
  });

  if (target.kind === "entry") {
    const entry = await db
      .select()
      .from(entries)
      .where(
        and(
          eq(entries.userId, userId),
          eq(entries.date, target.date),
          eq(entries.type, target.type),
        ),
      )
      .get();
    if (!entry) throw notFound("Entry");
    if (entry.private) throw new CoachError("excluded");
    touchpoint = entry.type;
    targetDate = entry.date;
    dates.add(entry.date);
    sourceEntries.add(entry.id);
    ownText.push(entry.wentWell, entry.didntGo, entry.doDifferently);
    experiments = await experimentContext(db, userId, tz);

    if (entry.type === "morning") {
      const prev = lastWorkingDayBefore(entry.date, workingDays);
      const [yesterdayRows, weekly] = await Promise.all([
        loadEntries(prev, prev),
        freshMemories(db, userId, "weekly", { limit: 1 }),
      ]);
      const yesterday = yesterdayRows.find((e) => e.type === "evening") ?? null;
      if (yesterday) {
        dates.add(yesterday.date);
        sourceEntries.add(yesterday.id);
      }
      thin = entry.doDifferently.trim() === "";
      const memory = weekly[0];
      user = renderMorning(common(), {
        weeklyMemory: memory ? { key: memory.periodKey, text: memory.text } : null,
        yesterday: yesterday ? textOf(yesterday) : null,
        entry: textOf(entry),
      });
    } else {
      const [recent, sameDay, weekly, sameDayJ, recentJ] = await Promise.all([
        loadEntries(addDays(entry.date, -3), addDays(entry.date, -1)),
        loadEntries(entry.date, entry.date),
        freshMemories(db, userId, "weekly", { limit: 2 }),
        loadJottings(entry.date, entry.date),
        loadJottings(addDays(entry.date, -3), addDays(entry.date, -1)),
      ]);
      const jottingsToday = planTodayJottings(sameDayJ);
      const recentJottings = planJottingDays(recentJ, RECENT_JOTTINGS_PER_DAY);
      // Like recent entries, recent jottings aren't the person's text tonight.
      recordJottings(recentJottings);
      const todayText = recordJottings([jottingsToday]);
      ownText.push(...todayText);
      for (const e of recent) {
        dates.add(e.date);
        sourceEntries.add(e.id);
      }
      const morning = sameDay.find((e) => e.type === "morning") ?? null;
      if (morning) sourceEntries.add(morning.id);
      // The entry is measured exactly as before jottings; today's jottings
      // then add their own length toward the minimum (§2.1).
      const collapsed = (s: string) => s.replace(/\s+/g, " ").trim().length;
      thin =
        collapsed(entry.wentWell + entry.didntGo + entry.doDifferently) +
          todayText.reduce((sum, t) => sum + collapsed(t), 0) <
        EVENING_MIN_CHARS;
      user = renderEvening(common(), {
        weeklyMemories: weekly.reverse().map((m) => ({ key: m.periodKey, text: m.text })),
        recent: recent.map(textOf),
        morning: morning ? textOf(morning) : null,
        entry: textOf(entry),
        jottingsToday,
        recentJottings,
      });
    }
  } else {
    const { periodType, periodKey } = target;
    const { from, to } = periodRange(periodType, periodKey);
    targetDate = from;
    const ownReview = await db
      .select()
      .from(reviews)
      .where(
        and(
          eq(reviews.userId, userId),
          eq(reviews.periodType, periodType),
          eq(reviews.periodKey, periodKey),
        ),
      )
      .get();
    if (ownReview?.private) throw new CoachError("excluded");
    const answers = ownReview ? parseAnswers(ownReview.answers) : null;
    const reviewText = answers
      ? { wentRight: answers[0], wentWrong: answers[1], doDifferently: answers[3] }
      : null;
    if (answers) ownText.push(...answers);
    if (ownReview) sourceReviews.add(ownReview.id);

    if (periodType === "week") {
      touchpoint = "weekly";
      const [weekEntries, strain, monthly, earlier, weekJ] = await Promise.all([
        loadEntries(from, to),
        db
          .selectDistinct({ date: safetyEvents.date })
          .from(safetyEvents)
          .where(and(eq(safetyEvents.userId, userId), between(safetyEvents.date, from, to)))
          .all(),
        freshMemories(db, userId, "monthly", { limit: 1 }),
        freshMemories(db, userId, "weekly", { before: periodKey, limit: 4 }),
        loadJottings(from, to),
      ]);
      const weekJottings = planJottingDays(weekJ, WEEK_JOTTINGS_PER_DAY);
      ownText.push(...recordJottings(weekJottings));
      experiments = await experimentContext(db, userId, tz);
      for (const e of weekEntries) {
        dates.add(e.date);
        sourceEntries.add(e.id);
        ownText.push(e.wentWell, e.didntGo, e.doDifferently);
      }
      thin = !regenerate && weekEntries.length < WEEKLY_MIN_ENTRIES;
      const m = monthly[0];
      user = renderWeekly(common(), {
        weekKey: periodKey,
        from,
        to,
        strainDays: strain.length,
        monthlyMemory: m ? { key: m.periodKey, text: m.text } : null,
        earlierWeeks: earlier.reverse().map((w) => ({ key: w.periodKey, text: w.text })),
        entries: weekEntries.map(textOf),
        jottings: weekJottings,
        review: reviewText,
      });
    } else {
      touchpoint = "monthly";
      const weekKeys = weeksOfMonth(periodKey);
      const [weekMemories, weekReviews, earlier, strain] = await Promise.all([
        freshMemories(db, userId, "weekly", { keys: weekKeys }),
        db
          .select()
          .from(reviews)
          .where(
            and(
              eq(reviews.userId, userId),
              eq(reviews.periodType, "week"),
              inArray(reviews.periodKey, weekKeys),
            ),
          )
          .all(),
        freshMemories(db, userId, "monthly", { before: periodKey, limit: 2 }),
        db
          .select({ date: safetyEvents.date })
          .from(safetyEvents)
          .where(and(eq(safetyEvents.userId, userId), between(safetyEvents.date, from, to)))
          .all(),
      ]);
      experiments = await experimentContext(db, userId, tz, {
        fromMs: dayStart(from, tz),
        toMs: dayStart(addDays(to, 1), tz),
      });
      const strainByWeek = new Map<string, Set<string>>();
      for (const e of strain) {
        const set = strainByWeek.get(weekKeyOf(e.date)) ?? new Set();
        set.add(e.date);
        strainByWeek.set(weekKeyOf(e.date), set);
      }
      thin = !regenerate && weekMemories.length < MONTHLY_MIN_MEMORIES;
      user = renderMonthly(common(), {
        monthKey: periodKey,
        strainWeeks: [...strainByWeek.values()].filter((d) => d.size >= 2).length,
        earlierMonths: earlier.reverse().map((m) => ({ key: m.periodKey, text: m.text })),
        weeks: weekKeys.map((weekKey) => {
          const memory = weekMemories.find((m) => m.periodKey === weekKey);
          const review = weekReviews.find((r) => r.periodKey === weekKey && !r.private);
          if (review) sourceReviews.add(review.id);
          return {
            weekKey,
            headline: memory?.headline ?? null,
            memory: memory?.text ?? null,
            review: review
              ? parseAnswers(review.answers)
                  .filter((a) => a.trim())
                  .join("\n")
              : null,
          };
        }),
        review: reviewText,
      });
    }
  }

  for (const e of experiments) for (const ch of e.checkins) dates.add(ch.date);
  for (const t of themeRows) for (const d of themeDates(t)) dates.add(d);

  return {
    touchpoint,
    targetDate,
    user,
    thin,
    ownText,
    sources: {
      entries: [...sourceEntries],
      reviews: [...sourceReviews],
      jottings: [...sourceJottings],
    },
    aliases: Object.fromEntries(experiments.map((e) => [e.alias, e.id])),
    normalise: {
      aliases: new Set(experiments.map((e) => e.alias)),
      activeCount: experiments.filter((e) => e.status === "active").length,
      contextDates: dates,
      isCoolingDown: coolingDown(suggestionRows, now),
    },
  };
}

/* ------------------------------------------------------------------------ */
/* The provider call, with the single-retry policy (§7.5, §8)               */
/* ------------------------------------------------------------------------ */

interface CallResult {
  output: CoachOutput;
  usage: Usage;
  model: string;
  sentText: string;
}

/** Reported after every provider attempt; usage is null when nothing was billed. */
export type AttemptReport = (attempt: { model: string; usage: Usage | null }) => Promise<void>;

export async function callWithPolicy(
  model: CoachModel,
  touchpoint: CoachTouchpoint,
  initialModel: string,
  user: string,
  ctx: NormaliseContext,
  onAttempt: AttemptReport = async () => undefined,
): Promise<CallResult> {
  const budget = TOUCHPOINTS[touchpoint];
  let modelId = initialModel;
  let maxTokens = budget.maxTokens;
  let sentText = user;
  for (let attempt = 0; ; attempt++) {
    try {
      let result: Awaited<ReturnType<typeof model.generate>>;
      try {
        result = await model.generate({
          system: PERSONA_AND_TASK[touchpoint],
          user: sentText,
          schema: LOOSE[touchpoint] as z.ZodType<unknown>,
          wireSchema: STRICT[touchpoint],
          maxTokens,
          effort: budget.effort,
          model: modelId,
          timeoutMs: budget.timeoutMs,
        });
      } catch (error) {
        const usage = error instanceof CoachProviderError ? (error.usage ?? null) : null;
        await onAttempt({ model: modelId, usage });
        throw error;
      }
      // Billed even if normalisation rejects it below.
      await onAttempt({ model: result.model, usage: result.usage });
      const output = normalise({ touchpoint, data: result.data } as RawOutput, ctx);
      return { output, usage: result.usage, model: result.model, sentText };
    } catch (error) {
      const e = error instanceof CoachProviderError ? error : new CoachProviderError("bad_request");
      if (attempt >= 1) throw e;
      if (e.kind === "provider_down") {
        await coachRuntime.sleep(RETRY_DELAY_MS);
      } else if (e.kind === "rate_limited") {
        if (e.retryAfterMs === undefined || e.retryAfterMs > MAX_RETRY_AFTER_MS) throw e;
        await coachRuntime.sleep(e.retryAfterMs);
      } else if (e.kind === "truncated") {
        maxTokens = Math.ceil(maxTokens * 1.5);
      } else if (e.kind === "malformed") {
        sentText = `${user}\n\n${MALFORMED_RETRY_LINE}`;
      } else if (e.kind === "model_missing") {
        const fallback = MODEL_FALLBACK[modelId];
        if (!fallback) throw e;
        modelId = fallback;
      } else {
        throw e;
      }
    }
  }
}

/* ------------------------------------------------------------------------ */
/* Requesting a note                                                        */
/* ------------------------------------------------------------------------ */

export interface RequestContext {
  db: Database;
  env: Env;
  userId: string;
  settings: SettingsRow;
  waitUntil: (promise: Promise<unknown>) => void;
}

/** Returns the note, or null when the input is too thin to call the model. */
export async function requestNote(
  rc: RequestContext,
  input: RequestCoachNoteInput,
): Promise<CoachNoteDto | null> {
  const { db, userId } = rc;
  const now = Date.now();
  const cred = await loadCredential(db, userId);
  if (cred.ciphertext === null || cred.iv === null || cred.keyVersion === null) {
    throw new CoachError("not_configured");
  }
  if (!cred.enabled) throw new CoachError("disabled");

  const prepared = await prepare(
    db,
    userId,
    rc.settings,
    cred,
    input.target,
    input.regenerate,
    now,
  );
  const targetKey = targetKeyOf(input.target);
  const backstop = matchesSafetyBackstop(...prepared.ownText);

  const notes = await db
    .select()
    .from(coachNotes)
    .where(and(eq(coachNotes.userId, userId), eq(coachNotes.targetKey, targetKey)))
    .orderBy(desc(coachNotes.createdAt))
    .all();
  const ready = notes.filter((n) => n.status === "ok");
  // One automatic note per target: editing doesn't regenerate (§2.1).
  if (!input.regenerate && ready[0]) return toNoteDto(ready[0]);
  // Never skip a possible crisis because the entry was short.
  if (prepared.thin && !backstop) return null;

  if (cred.pausedReason === "invalid_key") throw new CoachError("invalid_key", backstop);
  // Out of credit or at the spend cap: automatic touchpoints wait for a tap (§7.5).
  if (input.trigger === "auto" && cred.pausedReason && PAUSES_AUTOMATIC.has(cred.pausedReason)) {
    throw new CoachError(cred.pausedReason, backstop);
  }

  const modelId = TIER_MODELS[cred.tier][prepared.touchpoint];
  const inputHash = await sha256Hex(
    `${PROMPT_VERSION}\n${modelId}\n${prepared.touchpoint}\n${prepared.user}`,
  );
  // The same input already produced a note: return it rather than pay again (§8).
  const same = ready.find((n) => n.inputHash === inputHash);
  if (same) return toNoteDto(same);
  if (ready.length >= MAX_NOTES_PER_TARGET) throw new CoachError("rate_limited", backstop);

  // Spend ceiling, daily cap, burst limiter.
  const month = usageMonth(rc.settings.timeZone, now);
  const usage = await monthUsage(db, userId, month);
  if (centsOf(usage.costMicros) >= COACH_MONTHLY_CEILING_CENTS) {
    throw new CoachError("ceiling_reached", backstop);
  }
  // Counted from the call ledger, not from notes: deleted and failed notes were still calls.
  const today = await db
    .select({ n: count() })
    .from(coachCalls)
    .where(and(eq(coachCalls.userId, userId), gte(coachCalls.createdAt, now - 86_400_000)))
    .get();
  if ((today?.n ?? 0) >= DAILY_CALL_LIMIT) throw new CoachError("rate_limited", backstop);
  const { success } = await rc.env.COACH_RATE_LIMITER.limit({ key: userId });
  if (!success) throw new CoachError("rate_limited", backstop);

  // Claim the work: the unique (user, target, hash) key stops double calls.
  const noteId = newId();
  const claim = () =>
    db
      .insert(coachNotes)
      .values({
        id: noteId,
        userId,
        touchpoint: prepared.touchpoint,
        targetKind: input.target.kind,
        targetKey,
        targetDate: prepared.targetDate,
        promptVersion: PROMPT_VERSION,
        model: modelId,
        inputHash,
        status: "pending",
        output: null,
        sentText: prepared.user,
        experimentIds: JSON.stringify(prepared.aliases),
        createdAt: now,
      })
      .onConflictDoNothing()
      .returning({ id: coachNotes.id })
      .get();
  if (!(await claim())) {
    const other = notes.find((n) => n.inputHash === inputHash);
    if (other && other.status === "pending" && now - other.createdAt < PENDING_STALE_MS) {
      throw conflict("The coach is still writing this note.");
    }
    if (other) await db.delete(coachNotes).where(eq(coachNotes.id, other.id));
    if (!(await claim())) throw conflict("The coach is still writing this note.");
  }
  // Record what the prompt was built from, so hiding or deleting any of it
  // deletes this note too, even while it is still pending (§7.2).
  const sourceRows = [
    ...prepared.sources.entries.map((id) => ({ sourceKind: "entry" as const, sourceId: id })),
    ...prepared.sources.reviews.map((id) => ({ sourceKind: "review" as const, sourceId: id })),
    ...prepared.sources.jottings.map((id) => ({ sourceKind: "jotting" as const, sourceId: id })),
  ].map((r) => ({ noteId, userId, ...r }));
  // Chunked: a week with many jottings would pass D1's 100-parameter limit.
  const [firstPart, ...moreParts] = chunks(sourceRows, SOURCE_ROWS_PER_INSERT).map((part) =>
    db.insert(coachNoteSources).values(part).onConflictDoNothing(),
  );
  if (firstPart) await db.batch([firstPart, ...moreParts]);

  let apiKey: string;
  try {
    apiKey = await openKey(rc.env.COACH_KEY_ENCRYPTION_KEY, userId, {
      ciphertext: cred.ciphertext,
      iv: cred.iv,
      keyVersion: cred.keyVersion,
    });
  } catch (error) {
    await db.delete(coachNotes).where(eq(coachNotes.id, noteId));
    if (error instanceof KeyVaultError) throw new CoachError("invalid_key", backstop);
    throw error;
  }

  const work = generateAndStore(rc, {
    noteId,
    apiKey,
    modelId,
    prepared,
    month,
    targetKey,
  });
  // Finish and persist even if the browser goes away mid-call (§8).
  rc.waitUntil(work.catch(() => undefined));
  try {
    return await work;
  } catch (error) {
    if (error instanceof CoachProviderError) {
      throw new CoachError(coachKindOf(error.kind), backstop);
    }
    if (error instanceof SourcesChanged) throw new CoachError("excluded", backstop);
    throw error;
  }
}

/** An entry, review or jotting the prompt used was deleted or hidden while the call ran. */
class SourcesChanged extends Error {}

/**
 * Adds one provider call to the ledgers: the monthly spend meter
 * (coach_usage) and the rolling daily cap (coach_calls).
 */
async function recordCall(
  db: Database,
  userId: string,
  month: string,
  model: string,
  usage: Usage | null,
  now = Date.now(),
): Promise<void> {
  const inputTokens = usage ? usage.inputTokens + usage.cachedInputTokens : 0;
  const outputTokens = usage?.outputTokens ?? 0;
  const cost = usage ? estimateCostMicros(model, usage) : 0;
  await db.batch([
    db.insert(coachCalls).values({ id: newId(), userId, createdAt: now }),
    db
      .delete(coachCalls)
      .where(
        and(eq(coachCalls.userId, userId), lt(coachCalls.createdAt, now - CALL_LEDGER_KEEP_MS)),
      ),
    db
      .insert(coachUsage)
      .values({ userId, month, calls: 1, inputTokens, outputTokens, costMicros: cost })
      .onConflictDoUpdate({
        target: [coachUsage.userId, coachUsage.month],
        set: {
          calls: sql`${coachUsage.calls} + 1`,
          inputTokens: sql`${coachUsage.inputTokens} + ${inputTokens}`,
          outputTokens: sql`${coachUsage.outputTokens} + ${outputTokens}`,
          costMicros: sql`${coachUsage.costMicros} + ${cost}`,
        },
      }),
  ]);
}

/** True while the note still exists and every source is still there and not private. */
async function sourcesStillVisible(
  db: Database,
  userId: string,
  noteId: string,
  sources: Prepared["sources"],
): Promise<boolean> {
  const [note, entryCount, reviewCount, jottingCount] = await Promise.all([
    db
      .select({ id: coachNotes.id })
      .from(coachNotes)
      .where(and(eq(coachNotes.id, noteId), eq(coachNotes.userId, userId)))
      .get(),
    sources.entries.length === 0
      ? Promise.resolve({ n: 0 })
      : db
          .select({ n: count() })
          .from(entries)
          .where(
            and(
              eq(entries.userId, userId),
              inArray(entries.id, sources.entries),
              eq(entries.private, false),
            ),
          )
          .get(),
    sources.reviews.length === 0
      ? Promise.resolve({ n: 0 })
      : db
          .select({ n: count() })
          .from(reviews)
          .where(
            and(
              eq(reviews.userId, userId),
              inArray(reviews.id, sources.reviews),
              eq(reviews.private, false),
            ),
          )
          .get(),
    sources.jottings.length === 0
      ? Promise.resolve({ n: 0 })
      : db
          .select({ n: count() })
          .from(jottings)
          .where(
            and(
              eq(jottings.userId, userId),
              inArray(jottings.id, sources.jottings),
              eq(jottings.private, false),
            ),
          )
          .get(),
  ]);
  return (
    note !== undefined &&
    (entryCount?.n ?? 0) === sources.entries.length &&
    (reviewCount?.n ?? 0) === sources.reviews.length &&
    (jottingCount?.n ?? 0) === sources.jottings.length
  );
}

async function generateAndStore(
  rc: RequestContext,
  job: {
    noteId: string;
    apiKey: string;
    modelId: string;
    prepared: Prepared;
    month: string;
    targetKey: string;
  },
): Promise<CoachNoteDto> {
  const { db, userId } = rc;
  const { prepared } = job;
  let result: CallResult;
  try {
    result = await callWithPolicy(
      modelFor(job.apiKey),
      prepared.touchpoint,
      job.modelId,
      prepared.user,
      prepared.normalise,
      // Every attempt is a call, and billed ones cost money, whether or not
      // a note comes out of it (§2.1, §8).
      ({ model, usage }) => recordCall(db, userId, job.month, model, usage),
    );
  } catch (error) {
    await db.delete(coachNotes).where(eq(coachNotes.id, job.noteId));
    const kind = error instanceof CoachProviderError ? coachKindOf(error.kind) : null;
    if (kind && PAUSING.has(kind)) {
      await db
        .update(coachCredentials)
        .set({ pausedReason: kind, updatedAt: Date.now() })
        .where(eq(coachCredentials.userId, userId));
    }
    // Only the normalised kind is logged; never the key or the provider's body.
    console.warn("Coach call failed", { touchpoint: prepared.touchpoint, kind });
    throw error;
  }

  const now = Date.now();
  await db.batch([
    db
      .update(coachNotes)
      .set({
        status: "ok",
        output: JSON.stringify(result.output),
        model: result.model,
        sentText: result.sentText,
        inputTokens: result.usage.inputTokens + result.usage.cachedInputTokens,
        outputTokens: result.usage.outputTokens,
      })
      .where(eq(coachNotes.id, job.noteId)),
    db
      .update(coachCredentials)
      .set({ pausedReason: null })
      .where(eq(coachCredentials.userId, userId)),
  ]);

  // An entry or review this prompt used may have been deleted or hidden
  // while the provider worked (the note itself is then already gone). Don't
  // let its text live on in memory, themes or a note (§7.2).
  if (!(await sourcesStillVisible(db, userId, job.noteId, prepared.sources))) {
    await db.delete(coachNotes).where(eq(coachNotes.id, job.noteId));
    throw new SourcesChanged();
  }

  await applySideEffects(rc, job.noteId, prepared, result.output, now);

  const row = await db.select().from(coachNotes).where(eq(coachNotes.id, job.noteId)).get();
  if (!row) throw notFound("Coach note");
  return toNoteDto(row);
}

/** Strain counter, talk-to history, theme ledger and memory (§3). */
async function applySideEffects(
  rc: RequestContext,
  noteId: string,
  prepared: Prepared,
  output: CoachOutput,
  now: number,
): Promise<void> {
  const { db, userId } = rc;
  const today = localDate(now, rc.settings.timeZone);
  const eventDate =
    prepared.touchpoint === "morning" || prepared.touchpoint === "evening"
      ? prepared.targetDate
      : today;
  const level: SafetyLevel = output.data.safety.level;
  if (level !== "none") {
    await db.insert(safetyEvents).values({
      id: newId(),
      userId,
      date: eventDate,
      level,
      touchpoint: prepared.touchpoint,
      createdAt: now,
    });
  }
  const talkTo = output.touchpoint === "morning" ? null : output.data.talkTo;
  if (talkTo) {
    await db.insert(talkToSuggestions).values({
      id: newId(),
      userId,
      noteId,
      who: talkTo.who,
      themeKey: talkTo.themeKey,
      shownAt: now,
      response: null,
      respondedAt: null,
    });
  }
  if (output.touchpoint === "evening" && output.data.pattern) {
    const p = output.data.pattern;
    await mergeThemes(db, userId, [{ key: p.themeKey, dates: p.evidenceDates }], today, false);
  }
  // Crisis-level content is never written to memory (§4.3).
  if (output.touchpoint === "weekly" && level !== "crisis") {
    await mergeThemes(
      db,
      userId,
      output.data.themes.map((t) => ({
        key: t.key,
        label: t.label,
        kind: t.kind,
        withinControl: t.withinControl,
        dates: t.seenOnDates,
      })),
      today,
    );
    const key = targetKeyOfPrepared(prepared);
    await writeMemory(db, userId, "weekly", key, output.data.memory, output.data.headline);
  }
  if (output.touchpoint === "monthly" && level !== "crisis") {
    await writeMemory(
      db,
      userId,
      "monthly",
      targetKeyOfPrepared(prepared),
      output.data.memory,
      output.data.headline,
    );
  }
}

function targetKeyOfPrepared(p: Prepared): string {
  return p.touchpoint === "weekly" ? weekKeyOf(p.targetDate) : monthKeyOf(p.targetDate);
}
