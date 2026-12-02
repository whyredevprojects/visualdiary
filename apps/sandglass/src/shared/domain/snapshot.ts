/**
 * Parsing the allowance snapshot stored on a work day (JSON). Defensive:
 * anything malformed is dropped rather than credited.
 */

import type { AllowanceRule, Weekday } from "./types";

const isWeekday = (d: unknown): d is Weekday =>
  typeof d === "number" && Number.isInteger(d) && d >= 1 && d <= 7;

function toRule(value: unknown): AllowanceRule | null {
  if (!value || typeof value !== "object") return null;
  const v = value as Record<string, unknown>;
  if (
    typeof v.id !== "string" ||
    typeof v.name !== "string" ||
    typeof v.minutes !== "number" ||
    typeof v.usesPerDay !== "number" ||
    !Array.isArray(v.weekdays)
  ) {
    return null;
  }
  return {
    id: v.id,
    builtin: v.builtin === "lunch" ? "lunch" : null,
    name: v.name,
    minutes: Math.max(0, v.minutes),
    usesPerDay: Math.max(0, Math.floor(v.usesPerDay)),
    weekdays: v.weekdays.filter(isWeekday),
    tagId: typeof v.tagId === "string" ? v.tagId : null,
  };
}

export function allowanceRuleList(json: string): AllowanceRule[] {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(value)) return [];
  return value.flatMap((v) => {
    const rule = toRule(v);
    return rule ? [rule] : [];
  });
}
