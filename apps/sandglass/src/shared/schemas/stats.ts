/** Request schemas for stats and tag management. */

import { z } from "zod";
import { TAG_NAME_MAX } from "../domain";
import { isTagIcon } from "../stats/icons";
import { entityId, tagColor } from "./common";

export const statsRange = z.enum(["week", "period", "month", "year", "all"]);

export const statsQuery = z.object({
  range: statsRange.default("week"),
  /** Optional: the current range when missing. */
  key: z.string().trim().max(16).optional(),
});

export const tagName = z
  .string()
  .trim()
  .min(1, "Give the tag a name")
  .max(TAG_NAME_MAX, `At most ${TAG_NAME_MAX} characters`);

export const tagIcon = z.string().refine(isTagIcon, "Pick one of the offered icons");

export const createTagInput = z.strictObject({
  name: tagName,
  color: tagColor,
  icon: tagIcon,
});
export type CreateTagInput = z.input<typeof createTagInput>;

export const updateTagInput = z
  .strictObject({
    name: tagName.optional(),
    color: tagColor.optional(),
    icon: tagIcon.optional(),
    archived: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to change");
export type UpdateTagInput = z.input<typeof updateTagInput>;

export const reorderTagsInput = z.strictObject({
  ids: z.array(entityId).min(1).max(200),
});
export type ReorderTagsInput = z.input<typeof reorderTagsInput>;

export const mergeTagInput = z.strictObject({ into: entityId });
export type MergeTagInput = z.input<typeof mergeTagInput>;
