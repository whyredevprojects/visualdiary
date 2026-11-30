/**
 * Sends writing kept on this device (written offline, or left after a
 * failed save) to the server: once the signed-in user is known and whenever
 * the browser comes back online. Only that user's own drafts are sent, and
 * only while they are still the one signed in; a device copy is only sent
 * if it is newer than the server's.
 */

import type { QueryClient } from "@tanstack/react-query";
import type { DayDto, MeDto, ReviewDetailDto } from "../../shared/api";
import { api } from "./api";
import { draftKey, drafts, localWins } from "./local-drafts";
import {
  invalidateAfterEntry,
  invalidateAfterReview,
  keys,
  saveEntry,
  saveReview,
} from "./queries";

let running = false;

export async function syncLocalDrafts(qc: QueryClient, userId: string): Promise<void> {
  if (running || !navigator.onLine) return;
  running = true;
  // Stop if someone else signs in (or the session ends) part-way through.
  const stillSignedIn = () => qc.getQueryData<MeDto | null>(keys.me)?.user.id === userId;
  try {
    for (const local of drafts.all(userId)) {
      if (!stillSignedIn()) return;
      const key = draftKey(local);
      try {
        if (local.kind === "entry") {
          const day = await api<DayDto>("GET", `/days/${local.date}`);
          const server = day[local.type];
          if (!stillSignedIn()) return;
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
          if (!stillSignedIn()) return;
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
