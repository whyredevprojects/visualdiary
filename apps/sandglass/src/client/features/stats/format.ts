/** Display helpers for the Stats and Tags pages (formatting goes through the domain). */

import type { CSSProperties } from "react";
import type { TagDto } from "../../../shared/api";
import {
  type DisplayPrefs,
  formatDurationHm,
  formatHours,
  msToMinutes,
  UNTAGGED,
} from "../../../shared/domain";

type HoursPrefs = Pick<DisplayPrefs, "hoursFormat" | "decimalPlaces">;

/** "8.75 h" in decimal format, "8:45" in hours-and-minutes. */
export function hoursText(ms: number, prefs: HoursPrefs): string {
  const text = formatHours(msToMinutes(ms), prefs);
  return prefs.hoursFormat === "decimal" ? `${text} h` : text;
}

/** "+0:30" style signed duration for overtime. */
export function plusHm(ms: number): string {
  return `+${formatDurationHm(ms)}`;
}

/** "9:05" from minutes past local midnight (25:30 shows as 01:30). */
export function clockText(minutes: number, clock: "24" | "12"): string {
  const m = ((Math.round(minutes) % 1440) + 1440) % 1440;
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, "0");
  if (clock === "24") return `${String(h).padStart(2, "0")}:${mm}`;
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? "am" : "pm"}`;
}

export function percentText(share: number): string {
  if (share > 0 && share < 0.005) return "<1%";
  return `${Math.round(share * 100)}%`;
}

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** CSS custom properties for inline style (one-off values only). */
export function cssVars(
  vars: Record<`--${string}`, string | number>,
): CSSProperties & Record<string, string | number> {
  return vars as CSSProperties & Record<string, string | number>;
}

export interface TagView {
  id: string;
  name: string;
  icon: string;
  /** A CSS colour expression from the tag tokens. */
  color: string;
  untagged: boolean;
  archived: boolean;
}

/** How a tag id from stats is shown (unknown ids fall back to a neutral "Other"). */
export function tagView(tagId: string, tags: readonly TagDto[] | undefined): TagView {
  if (tagId === UNTAGGED) {
    return {
      id: tagId,
      name: "Untagged",
      icon: "circle-question",
      color: "var(--sg-untagged)",
      untagged: true,
      archived: false,
    };
  }
  const t = tags?.find((x) => x.id === tagId);
  if (!t) {
    return {
      id: tagId,
      name: "Unknown tag",
      icon: "ellipsis",
      color: "var(--sg-tag-6)",
      untagged: false,
      archived: true,
    };
  }
  return {
    id: t.id,
    name: t.name,
    icon: t.icon,
    color: `var(--sg-${t.color})`,
    untagged: false,
    archived: t.archived,
  };
}

/** The swatch names (theming.md §3.6), in TAG_COLORS order. */
export const TAG_COLOR_NAMES: Readonly<Record<string, string>> = {
  "tag-1": "Gold",
  "tag-2": "Teal",
  "tag-3": "Blue",
  "tag-4": "Magenta",
  "tag-5": "Violet",
  "tag-6": "Grey",
};
