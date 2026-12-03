import { badRequest, conflict, HttpError, notFound } from "@workspace/accounts/app";
import { and, desc, eq, lt, type SQL } from "drizzle-orm";
import { Hono } from "hono";
import type {
  CoachMemoryDto,
  CoachMemoryItemDto,
  CoachNoteDto,
  CoachSentDto,
  CoachStateDto,
  ExperimentDto,
} from "../../shared/api";
import type { ExperimentDraft } from "../../shared/coach";
import { localDate } from "../../shared/dates";
import { MAX_ACTIVE_EXPERIMENTS } from "../../shared/domain";
import { isValidPeriodKey } from "../../shared/periods";
import {
  acceptExperimentSchema,
  checkinSchema,
  requestCoachNoteSchema,
  setCoachKeySchema,
  talkToResponseSchema,
  updateCoachSettingsSchema,
  updateExperimentSchema,
  updateMemorySchema,
} from "../../shared/schemas";
import { CoachError, coachKindOf } from "../coach/errors";
import { sealKey } from "../coach/key-vault";
import { activeExperimentCount, activeThemes, experimentDtos, toMemoryDto } from "../coach/ledger";
import { CoachProviderError } from "../coach/provider";
import { modelFor, requestNote, toNoteDto } from "../coach/service";
import {
  coachState,
  loadCredential,
  removeKey,
  storeKey,
  updateCredentialSettings,
  usageMonth,
} from "../coach/state";
import type { Database } from "../db/client";
import {
  coachNotes,
  coachUsage,
  experimentCheckins,
  experiments,
  memories,
  safetyEvents,
  talkToSuggestions,
  themes,
} from "../db/schema";
import type { AppEnv } from "../env";
import { parseDateParam } from "../journal";
import { isUniqueViolation } from "../lib/db-errors";
import { newId } from "../lib/ids";
import { parseBody } from "../lib/validation";
import { requireUser } from "../middleware";
import { ensureSettings, readSettings } from "../settings";

async function requireNote(db: Database, userId: string, id: string) {
  const row = await db
    .select()
    .from(coachNotes)
    .where(and(eq(coachNotes.id, id), eq(coachNotes.userId, userId), eq(coachNotes.status, "ok")))
    .get();
  if (!row) throw notFound("Coach note");
  return row;
}

async function requireExperiment(db: Database, userId: string, id: string) {
  const row = await db
    .select()
    .from(experiments)
    .where(and(eq(experiments.id, id), eq(experiments.userId, userId)))
    .get();
  if (!row) throw notFound("Experiment");
  return row;
}

async function experimentDto(db: Database, userId: string, id: string): Promise<ExperimentDto> {
  const row = await requireExperiment(db, userId, id);
  const [dto] = await experimentDtos(db, userId, [row]);
  if (!dto) throw notFound("Experiment");
  return dto;
}

/** The experiment a note proposed, if any (morning intention, evening experiment, weekly focus). */
function proposalOf(note: CoachNoteDto): (ExperimentDraft & { reviewAfterDays: number }) | null {
  const out = note.output;
  switch (out.touchpoint) {
    case "morning": {
      const i = out.data.intention;
      if (!i || i.source === "carried_forward") return null;
      return { title: i.title, plan: i.plan, why: i.why, reviewAfterDays: 5 };
    }
    case "evening":
      return out.data.experiment;
    case "weekly":
      return out.data.focus ? { ...out.data.focus, reviewAfterDays: 5 } : null;
    default:
      return null;
  }
}

const tooManyActive = () =>
  conflict(
    `At most ${MAX_ACTIVE_EXPERIMENTS} experiments can run at once. Finish or drop one first.`,
  );

export const coachRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .get("/", async (c) => {
    const { db, user } = c.var;
    const s = await readSettings(db, user.id, c.req.raw);
    return c.json<CoachStateDto>(await coachState(db, user.id, s.timeZone));
  })

  /* ------------------------------ key ---------------------------------- */

  .put("/key", async (c) => {
    const { db, user } = c.var;
    const { apiKey } = await parseBody(c, setCoachKeySchema);
    if (!c.env.COACH_KEY_ENCRYPTION_KEY) {
      throw new HttpError(503, "coach_not_configured", "The coach isn't set up on this server");
    }
    const { success } = await c.env.COACH_RATE_LIMITER.limit({ key: user.id });
    if (!success) throw new CoachError("rate_limited");
    // Validate with the cheapest call before storing anything (§7.4).
    try {
      await modelFor(apiKey).checkKey();
    } catch (error) {
      if (error instanceof CoachProviderError) throw new CoachError(coachKindOf(error.kind));
      throw error;
    }
    await storeKey(db, user.id, await sealKey(c.env.COACH_KEY_ENCRYPTION_KEY, user.id, apiKey));
    const s = await ensureSettings(db, user.id, c.req.raw);
    return c.json<CoachStateDto>(await coachState(db, user.id, s.timeZone));
  })

  .delete("/key", async (c) => {
    const { db, user } = c.var;
    await removeKey(db, user.id);
    const s = await ensureSettings(db, user.id, c.req.raw);
    return c.json<CoachStateDto>(await coachState(db, user.id, s.timeZone));
  })

  .patch("/settings", async (c) => {
    const { db, user } = c.var;
    const input = await parseBody(c, updateCoachSettingsSchema);
    const row = await loadCredential(db, user.id);
    if (input.enabled && row.ciphertext === null) throw new CoachError("not_configured");
    const t = input.touchpoints ?? {};
    // Column-level update: never rewrites the key columns read above (§7.2).
    const updated = await updateCredentialSettings(
      db,
      user.id,
      {
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.tier !== undefined ? { tier: input.tier } : {}),
        ...(input.profile !== undefined ? { profile: input.profile } : {}),
        ...(t.morning !== undefined ? { morning: t.morning } : {}),
        ...(t.evening !== undefined ? { evening: t.evening } : {}),
        ...(t.weekly !== undefined ? { weekly: t.weekly } : {}),
        ...(t.monthly !== undefined ? { monthly: t.monthly } : {}),
        // Switching tier is the offered fix for a model this key can't use.
        ...(input.tier !== undefined && row.pausedReason === "no_access"
          ? { pausedReason: null }
          : {}),
      },
      // Enabling needs a key, checked again at write time in case it was just removed.
      { requireKey: input.enabled === true },
    );
    if (!updated) throw new CoachError("not_configured");
    const s = await ensureSettings(db, user.id, c.req.raw);
    return c.json<CoachStateDto>(await coachState(db, user.id, s.timeZone));
  })

  /* ----------------------------- notes --------------------------------- */

  .post("/notes", async (c) => {
    const { db, user } = c.var;
    const input = await parseBody(c, requestCoachNoteSchema);
    if (input.target.kind === "entry") parseDateParam(input.target.date);
    else if (!isValidPeriodKey(input.target.periodType, input.target.periodKey)) {
      throw badRequest("Invalid period key", { "target.periodKey": "Invalid period key" });
    }
    const settings = await ensureSettings(db, user.id, c.req.raw);
    const note = await requestNote(
      {
        db,
        env: c.env,
        userId: user.id,
        settings,
        waitUntil: (p) => c.executionCtx.waitUntil(p),
      },
      input,
    );
    // Too little to say: no call was made, and the UI shows nothing (§2.1).
    if (!note) return c.body(null, 204);
    return c.json<CoachNoteDto>(note);
  })

  .get("/notes", async (c) => {
    const { db, user } = c.var;
    const date = c.req.query("date");
    const period = c.req.query("period");
    if ((date === undefined) === (period === undefined)) {
      throw badRequest("Pass exactly one of `date` or `period`");
    }
    let where: SQL | undefined;
    if (date !== undefined) {
      where = and(
        eq(coachNotes.targetKind, "entry"),
        eq(coachNotes.targetDate, parseDateParam(date)),
      );
    } else {
      const [type, key = ""] = (period ?? "").split(":");
      if ((type !== "week" && type !== "month") || !isValidPeriodKey(type, key)) {
        throw badRequest("Expected period like week:2026-W49 or month:2026-11", {
          period: "Invalid period",
        });
      }
      where = eq(coachNotes.targetKey, `${type}:${key}`);
    }
    const rows = await db
      .select()
      .from(coachNotes)
      .where(and(eq(coachNotes.userId, user.id), eq(coachNotes.status, "ok"), where))
      .orderBy(desc(coachNotes.createdAt))
      .all();
    return c.json<CoachNoteDto[]>(rows.map(toNoteDto));
  })

  .get("/notes/:id/sent", async (c) => {
    const { db, user } = c.var;
    const row = await requireNote(db, user.id, c.req.param("id"));
    return c.json<CoachSentDto>({
      noteId: row.id,
      model: row.model,
      sentText: row.sentText,
      inputTokens: row.inputTokens,
      outputTokens: row.outputTokens,
    });
  })

  // Removes the note, its stored request text and any unaccepted proposal (§7.2).
  .delete("/notes/:id", async (c) => {
    const { db, user } = c.var;
    const row = await requireNote(db, user.id, c.req.param("id"));
    await db.batch([
      db.delete(coachNotes).where(and(eq(coachNotes.id, row.id), eq(coachNotes.userId, user.id))),
      db
        .update(experiments)
        .set({ sourceNoteId: null })
        .where(and(eq(experiments.userId, user.id), eq(experiments.sourceNoteId, row.id))),
      db
        .update(talkToSuggestions)
        .set({ noteId: null })
        .where(and(eq(talkToSuggestions.userId, user.id), eq(talkToSuggestions.noteId, row.id))),
    ]);
    return c.body(null, 204);
  })

  /* --------------------------- experiments ----------------------------- */

  .get("/experiments", async (c) => {
    const { db, user } = c.var;
    return c.json<ExperimentDto[]>(await experimentDtos(db, user.id));
  })

  .post("/experiments", async (c) => {
    const { db, user } = c.var;
    const input = await parseBody(c, acceptExperimentSchema);
    const note = toNoteDto(await requireNote(db, user.id, input.noteId));
    const proposal = proposalOf(note);
    if (!proposal) throw badRequest("This note has no experiment to accept");
    if ((await activeExperimentCount(db, user.id)) >= MAX_ACTIVE_EXPERIMENTS) {
      throw tooManyActive();
    }
    const now = Date.now();
    const id = newId();
    try {
      await db.insert(experiments).values({
        id,
        userId: user.id,
        title: input.title ?? proposal.title,
        plan: input.plan ?? proposal.plan,
        why: proposal.why,
        status: "active",
        sourceNoteId: note.id,
        reviewAfterDays: proposal.reviewAfterDays,
        createdAt: now,
        updatedAt: now,
        closedAt: null,
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict("This experiment was already accepted");
      throw error;
    }
    return c.json<ExperimentDto>(await experimentDto(db, user.id, id), 201);
  })

  .patch("/experiments/:id", async (c) => {
    const { db, user } = c.var;
    const row = await requireExperiment(db, user.id, c.req.param("id"));
    const input = await parseBody(c, updateExperimentSchema);
    const status = input.status ?? row.status;
    if (status === "active" && row.status !== "active") {
      if ((await activeExperimentCount(db, user.id)) >= MAX_ACTIVE_EXPERIMENTS) {
        throw tooManyActive();
      }
    }
    const now = Date.now();
    await db
      .update(experiments)
      .set({
        status,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.plan !== undefined ? { plan: input.plan } : {}),
        closedAt: status === "active" ? null : (row.closedAt ?? now),
        updatedAt: now,
      })
      .where(and(eq(experiments.id, row.id), eq(experiments.userId, user.id)));
    return c.json<ExperimentDto>(await experimentDto(db, user.id, row.id));
  })

  // The person confirms (or corrects) a check-in; one per experiment per date.
  .post("/experiments/:id/checkins", async (c) => {
    const { db, user } = c.var;
    const row = await requireExperiment(db, user.id, c.req.param("id"));
    const input = await parseBody(c, checkinSchema);
    const date = parseDateParam(input.date);
    // Keep the phrase the coach relied on, when an evening note proposed this check-in.
    const notes = await db
      .select()
      .from(coachNotes)
      .where(
        and(
          eq(coachNotes.userId, user.id),
          eq(coachNotes.targetKey, `${date}:evening`),
          eq(coachNotes.status, "ok"),
        ),
      )
      .orderBy(desc(coachNotes.createdAt))
      .all();
    let evidence: string | null = null;
    for (const n of notes.map(toNoteDto)) {
      if (n.output.touchpoint !== "evening") continue;
      const hit = n.output.data.experimentCheckins.find(
        (ch) => n.experimentIds[ch.experimentId] === row.id,
      );
      if (hit) {
        evidence = hit.evidence;
        break;
      }
    }
    await db
      .insert(experimentCheckins)
      .values({
        experimentId: row.id,
        userId: user.id,
        date,
        outcome: input.outcome,
        evidence,
        createdAt: Date.now(),
      })
      .onConflictDoUpdate({
        target: [experimentCheckins.experimentId, experimentCheckins.date],
        set: { outcome: input.outcome, evidence },
      });
    return c.json<ExperimentDto>(await experimentDto(db, user.id, row.id));
  })

  /* ----------------------------- talk-to ------------------------------- */

  .post("/talk-to/:noteId", async (c) => {
    const { db, user } = c.var;
    const { response } = await parseBody(c, talkToResponseSchema);
    const updated = await db
      .update(talkToSuggestions)
      .set({ response, respondedAt: Date.now() })
      .where(
        and(
          eq(talkToSuggestions.userId, user.id),
          eq(talkToSuggestions.noteId, c.req.param("noteId")),
        ),
      )
      .returning({ id: talkToSuggestions.id })
      .all();
    if (updated.length === 0) throw notFound("Suggestion");
    return c.body(null, 204);
  })

  /* ----------------------------- memory -------------------------------- */

  .get("/memory", async (c) => {
    const { db, user } = c.var;
    const s = await readSettings(db, user.id, c.req.raw);
    const today = localDate(Date.now(), s.timeZone);
    const [memoryRows, themeRows, experimentList] = await Promise.all([
      db
        .select()
        .from(memories)
        .where(eq(memories.userId, user.id))
        .orderBy(desc(memories.periodKey))
        .all(),
      activeThemes(db, user.id, today),
      experimentDtos(db, user.id),
    ]);
    return c.json<CoachMemoryDto>({
      memories: memoryRows.map(toMemoryDto),
      themes: themeRows.map((t) => ({
        key: t.key,
        label: t.label,
        kind: t.kind,
        count: t.count,
        lastSeen: t.lastSeen,
      })),
      experiments: experimentList,
    });
  })

  .patch("/memory/:id", async (c) => {
    const { db, user } = c.var;
    const { text } = await parseBody(c, updateMemorySchema);
    const row = await db
      .update(memories)
      .set({ text, editedByUser: true, stale: false, updatedAt: Date.now() })
      .where(and(eq(memories.id, c.req.param("id")), eq(memories.userId, user.id)))
      .returning()
      .get();
    if (!row) throw notFound("Memory");
    return c.json<CoachMemoryItemDto>(toMemoryDto(row));
  })

  .delete("/memory/:id", async (c) => {
    const { db, user } = c.var;
    const row = await db
      .delete(memories)
      .where(and(eq(memories.id, c.req.param("id")), eq(memories.userId, user.id)))
      .returning({ id: memories.id })
      .get();
    if (!row) throw notFound("Memory");
    return c.body(null, 204);
  })

  // All AI data; keeps entries, the key, and experiments the person accepted (§7.2).
  .delete("/data", async (c) => {
    const { db, user } = c.var;
    const s = await ensureSettings(db, user.id, c.req.raw);
    await deleteCoachData(db, user.id, usageMonth(s.timeZone));
    return c.body(null, 204);
  });

/**
 * The coach's spend ledger: older months go with "Delete all AI data", the
 * current month's row and the 48-hour call ledger stay. They hold counts
 * and estimated cost only, no personal content, and keeping them is what
 * stops a delete from resetting the monthly ceiling and the daily cap.
 */
export function pastUsage(db: Database, userId: string, currentMonth: string) {
  return db
    .delete(coachUsage)
    .where(and(eq(coachUsage.userId, userId), lt(coachUsage.month, currentMonth)));
}

export async function deleteCoachData(
  db: Database,
  userId: string,
  currentMonth: string,
): Promise<void> {
  await db.batch([
    db.delete(coachNotes).where(eq(coachNotes.userId, userId)),
    db.delete(memories).where(eq(memories.userId, userId)),
    db.delete(themes).where(eq(themes.userId, userId)),
    db.delete(talkToSuggestions).where(eq(talkToSuggestions.userId, userId)),
    pastUsage(db, userId, currentMonth),
    db.delete(safetyEvents).where(eq(safetyEvents.userId, userId)),
    db.update(experiments).set({ sourceNoteId: null }).where(eq(experiments.userId, userId)),
  ]);
}
