/** Row → DTO mapping. DTOs never carry user ids or secrets. */

import type {
  EntryDto,
  JottingDto,
  PushDeviceDto,
  ReviewDto,
  ReviewSummaryDto,
} from "../shared/api";
import { periodLabel } from "../shared/periods";
import type { EntryRow, JottingRow, PushSubscriptionRow, ReviewRow } from "./db/schema";

export function toEntryDto(row: EntryRow): EntryDto {
  return {
    id: row.id,
    date: row.date,
    type: row.type,
    form: row.form,
    wentWell: row.wentWell,
    didntGo: row.didntGo,
    doDifferently: row.doDifferently,
    intentionOutcome: row.intentionOutcome,
    feel: row.feel,
    status: row.status,
    backfilled: row.backfilled,
    private: row.private,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt,
  };
}

export function parseAnswers(json: string): [string, string, string, string] {
  try {
    const value: unknown = JSON.parse(json);
    if (Array.isArray(value)) {
      const s = (i: number) => (typeof value[i] === "string" ? (value[i] as string) : "");
      return [s(0), s(1), s(2), s(3)];
    }
  } catch {
    // fall through
  }
  return ["", "", "", ""];
}

export function toReviewDto(row: ReviewRow): ReviewDto {
  return {
    id: row.id,
    periodType: row.periodType,
    periodKey: row.periodKey,
    answers: parseAnswers(row.answers),
    status: row.status,
    private: row.private,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    completedAt: row.completedAt,
  };
}

export function toReviewSummaryDto(row: ReviewRow): ReviewSummaryDto {
  const answers = parseAnswers(row.answers);
  const first = answers.find((a) => a.trim() !== "") ?? "";
  return {
    periodType: row.periodType,
    periodKey: row.periodKey,
    label: periodLabel(row.periodType, row.periodKey),
    status: row.status,
    firstLine: first.trim().split("\n")[0] ?? "",
    updatedAt: row.updatedAt,
  };
}

export function toPushDeviceDto(row: PushSubscriptionRow): PushDeviceDto {
  return {
    id: row.id,
    endpoint: row.endpoint,
    label: row.label,
    createdAt: row.createdAt,
    lastSuccessAt: row.lastSuccessAt,
  };
}

export function toJottingDto(row: JottingRow): JottingDto {
  return {
    id: row.id,
    date: row.date,
    localTime: row.localTime,
    occurredAt: row.occurredAt,
    text: row.text,
    private: row.private,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
