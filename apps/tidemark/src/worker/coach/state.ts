/** The coach's per-user state: credential row, settings and usage meter. */

import { and, eq, isNotNull } from "drizzle-orm";
import type { CoachStateDto } from "../../shared/api";
import { localDate, monthKeyOf } from "../../shared/dates";
import { COACH_MONTHLY_CEILING_CENTS, DEFAULT_COACH_TIER } from "../../shared/domain";
import type { Database } from "../db/client";
import { type CoachCredentialRow, coachCredentials, coachUsage } from "../db/schema";

export function defaultCredentialRow(userId: string, now: number): CoachCredentialRow {
  return {
    userId,
    ciphertext: null,
    iv: null,
    keyVersion: null,
    keyHint: null,
    enabled: false,
    tier: DEFAULT_COACH_TIER,
    morning: true,
    evening: true,
    weekly: true,
    monthly: true,
    profile: "",
    pausedReason: null,
    lastValidatedAt: null,
    createdAt: now,
    updatedAt: now,
  };
}

export async function loadCredential(db: Database, userId: string): Promise<CoachCredentialRow> {
  const row = await db
    .select()
    .from(coachCredentials)
    .where(eq(coachCredentials.userId, userId))
    .get();
  return row ?? defaultCredentialRow(userId, Date.now());
}

/** The non-secret columns PATCH /coach/settings (and the service) may change. */
export type CredentialSettings = Partial<
  Pick<
    CoachCredentialRow,
    "enabled" | "tier" | "morning" | "evening" | "weekly" | "monthly" | "profile" | "pausedReason"
  >
>;

/**
 * Writes only the given settings columns, never the key columns, so a
 * request racing DELETE /coach/key can't bring a removed key back. With
 * `requireKey`, nothing is written unless a key is stored; returns whether
 * a row was updated.
 */
export async function updateCredentialSettings(
  db: Database,
  userId: string,
  changes: CredentialSettings,
  options: { requireKey?: boolean } = {},
): Promise<boolean> {
  const now = Date.now();
  await db.insert(coachCredentials).values(defaultCredentialRow(userId, now)).onConflictDoNothing();
  const updated = await db
    .update(coachCredentials)
    .set({ ...changes, updatedAt: now })
    .where(
      and(
        eq(coachCredentials.userId, userId),
        options.requireKey ? isNotNull(coachCredentials.ciphertext) : undefined,
      ),
    )
    .returning({ userId: coachCredentials.userId })
    .get();
  return updated !== undefined;
}

/** Stores a validated, sealed key and switches the coach on (the only writer of the key). */
export async function storeKey(
  db: Database,
  userId: string,
  sealed: { ciphertext: string; iv: string; keyVersion: number; hint: string },
): Promise<void> {
  const now = Date.now();
  const key = {
    ciphertext: sealed.ciphertext,
    iv: sealed.iv,
    keyVersion: sealed.keyVersion,
    keyHint: sealed.hint,
    enabled: true,
    pausedReason: null,
    lastValidatedAt: now,
    updatedAt: now,
  };
  await db
    .insert(coachCredentials)
    .values({ ...defaultCredentialRow(userId, now), ...key })
    .onConflictDoUpdate({ target: coachCredentials.userId, set: key });
}

/** Deletes the ciphertext and turns the coach off (§7.2 "Remove key"). */
export async function removeKey(db: Database, userId: string): Promise<void> {
  await db
    .update(coachCredentials)
    .set({
      ciphertext: null,
      iv: null,
      keyVersion: null,
      keyHint: null,
      enabled: false,
      pausedReason: null,
      updatedAt: Date.now(),
    })
    .where(eq(coachCredentials.userId, userId));
}

export function usageMonth(timeZone: string, now = Date.now()): string {
  return monthKeyOf(localDate(now, timeZone));
}

export async function monthUsage(db: Database, userId: string, month: string) {
  const row = await db
    .select()
    .from(coachUsage)
    .where(and(eq(coachUsage.userId, userId), eq(coachUsage.month, month)))
    .get();
  return { calls: row?.calls ?? 0, costMicros: row?.costMicros ?? 0 };
}

export const centsOf = (micros: number) => Math.round(micros / 10_000);

export function toCoachStateDto(
  row: CoachCredentialRow,
  usage: { month: string; calls: number; costMicros: number },
): CoachStateDto {
  return {
    configured: row.ciphertext !== null,
    keyHint: row.keyHint,
    enabled: row.enabled && row.ciphertext !== null,
    tier: row.tier,
    touchpoints: {
      morning: row.morning,
      evening: row.evening,
      weekly: row.weekly,
      monthly: row.monthly,
    },
    profile: row.profile,
    pausedReason: row.pausedReason,
    usage: {
      month: usage.month,
      calls: usage.calls,
      estimatedCents: centsOf(usage.costMicros),
      ceilingCents: COACH_MONTHLY_CEILING_CENTS,
    },
  };
}

export async function coachState(
  db: Database,
  userId: string,
  timeZone: string,
): Promise<CoachStateDto> {
  const month = usageMonth(timeZone);
  const [row, usage] = await Promise.all([
    loadCredential(db, userId),
    monthUsage(db, userId, month),
  ]);
  return toCoachStateDto(row, { month, ...usage });
}
