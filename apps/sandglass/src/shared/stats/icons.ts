/**
 * The icons a tag may use: Font Awesome Free solid names that are copied
 * into public/icons/fa (scripts/icons/stats.json and shell.json), so every
 * choice renders from our own origin. The starter tags' icons come first.
 */

import { STARTER_TAGS } from "../domain";

export const TAG_ICONS: readonly string[] = [
  ...STARTER_TAGS.map((t) => t.icon),
  "mug-hot",
  "cart-shopping",
  "car",
  "bus",
  "train",
  "bicycle",
  "person-walking",
  "stethoscope",
  "tooth",
  "pills",
  "heart-pulse",
  "child",
  "baby",
  "school",
  "house",
  "dog",
  "dumbbell",
  "phone",
  "comments",
  "envelope",
  "laptop",
  "briefcase",
  "graduation-cap",
  "building-columns",
  "book",
  "gas-pump",
  "wrench",
  "plane",
  "sun",
  "moon",
  "cake-candles",
  /** The default for a tag made inline in the step-out sheet. */
  "tag",
];

export function isTagIcon(name: string): boolean {
  return TAG_ICONS.includes(name);
}
