/** The coach's per-user state: credential row, settings and usage meter. */

import { and, eq } from "drizzle-orm";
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

export async function saveCredential(db: Database, row: CoachCredentialRow): Promise<void> {
  const { userId: _u, createdAt: _c, ...set } = row;
  await db
    .insert(coachCredentials)
    .values(row)
    .onConflictDoUpdate({ target: coachCredentials.userId, set });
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
