/**
 * Sends writing kept on this device (written offline, or left after a
 * failed save) to the server: on start-up and whenever the browser comes
 * back online. A device copy is only sent if it is newer than the server's.
 */

import type { QueryClient } from "@tanstack/react-query";
import type { DayDto, ReviewDetailDto } from "../../shared/api";
import { api } from "./api";
import { draftKey, drafts, localWins } from "./local-drafts";
import { invalidateAfterEntry, invalidateAfterReview, saveEntry, saveReview } from "./queries";

let running = false;

export async function syncLocalDrafts(qc: QueryClient): Promise<void> {
  if (running || !navigator.onLine) return;
  running = true;
  try {
    for (const local of drafts.all()) {
      const key = draftKey(local);
      try {
        if (local.kind === "entry") {
          const day = await api<DayDto>("GET", `/days/${local.date}`);
          const server = day[local.type];
          if (!day.editable || !localWins(local, server?.updatedAt ?? null)) {
            drafts.removeIfUnchanged(key, local.savedAt);
            continue;
          }
          const entry = await saveEntry(local.date, local.type, local.input);
          drafts.removeIfUnchanged(key, local.savedAt);
          invalidateAfterEntry(qc, entry);
        } else {
          const detail = await api<ReviewDetailDto>(
            "GET",
            `/reviews/${local.periodType}/${local.periodKey}`,
          );
          if (
            detail.window.state !== "open" ||
            !localWins(local, detail.review?.updatedAt ?? null)
          ) {
            drafts.removeIfUnchanged(key, local.savedAt);
            continue;
          }
          const review = await saveReview(local.periodType, local.periodKey, local.input);
          drafts.removeIfUnchanged(key, local.savedAt);
          invalidateAfterReview(qc, review);
        }
      } catch {
        // Keep the device copy; we'll try again next time.
      }
    }
  } finally {
    running = false;
  }
}
