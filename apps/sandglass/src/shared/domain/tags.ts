/**
 * Starter tags and the fixed tag colour tokens (theming.md §3.6). Colours
 * are app tokens (`--sg-tag-1` … `--sg-tag-6`), defined per scheme in the
 * theme, never free hex values.
 */

export type TagColor = "tag-1" | "tag-2" | "tag-3" | "tag-4" | "tag-5" | "tag-6";
export const TAG_COLORS: readonly TagColor[] = [
  "tag-1",
  "tag-2",
  "tag-3",
  "tag-4",
  "tag-5",
  "tag-6",
];

export interface StarterTag {
  /** Stable key for built-in behaviour; only Lunch has one. */
  builtin: "lunch" | null;
  name: string;
  color: TagColor;
  /** Font Awesome Free solid icon name. */
  icon: string;
}

/** Lunch is built in: it can be renamed but not deleted. */
export const STARTER_TAGS: readonly StarterTag[] = [
  { builtin: "lunch", name: "Lunch", color: "tag-1", icon: "utensils" },
  { builtin: null, name: "Errand", color: "tag-2", icon: "bag-shopping" },
  { builtin: null, name: "Appointment", color: "tag-3", icon: "calendar-check" },
  { builtin: null, name: "Family", color: "tag-4", icon: "people-roof" },
  { builtin: null, name: "Personal", color: "tag-5", icon: "user" },
  { builtin: null, name: "Other", color: "tag-6", icon: "ellipsis" },
];

export const TAG_NAME_MAX = 40;
