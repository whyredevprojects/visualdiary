/**
 * Sends writing kept on this device (written offline, or left after a
 * failed save) to the server: once the signed-in user is known and whenever
 * the browser comes back online. Only that user's own drafts are sent, and
 * only while they are still the one signed in; a device copy is only sent
 * if it is newer than the server's.
 *
 * Jottings are created, never overwritten: PUT is create-if-absent under the
 * draft's own id, so a replay after a lost response can't duplicate one.
 */

import type { QueryClient } from "@tanstack/react-query";
import type { DayDto, MeDto, ReviewDetailDto } from "../../shared/api";
import { ApiError, api } from "./api";
import { draftKey, drafts, type LocalDraft, localWins } from "./local-drafts";
import {
  invalidateAfterEntry,
  invalidateAfterJotting,
  invalidateAfterReview,
  keys,
  patchJotting,
  putJotting,
  saveEntry,
  saveReview,
} from "./queries";

let running = false;

type JottingDraft = Extract<LocalDraft, { kind: "jotting" }>;

/** Whether a failed jotting sync should keep the device copy for another try. */
export function keepJottingDraft(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  // Offline or a server fault: try again later. At the daily cap: keep the
  // text visible "On this device" so it can be copied. Anything else (bad
  // input, an id someone else holds) will never succeed.
  return error.isNetwork || error.status >= 500 || error.code === "jotting_daily_cap";
}

async function syncJotting(qc: QueryClient, local: JottingDraft, key: string): Promise<void> {
  try {
    const { input } = local;
    let { jotting } = await putJotting(local.id, {
      text: input.text,
      occurredAt: local.occurredAt,
      private: input.private,
    });
    // The create landed earlier but its response was lost, and the jotting
    // was edited on this device since: bring the server copy up to date.
    if (jotting.text !== input.text.trim() || jotting.private !== input.private) {
      try {
        jotting = (await patchJotting(local.id, { text: input.text, private: input.private }))
          .jotting;
      } catch (error) {
        if (!(error instanceof ApiError && error.code === "jotting_too_old")) throw error;
      }
    }
    drafts.removeIfUnchanged(key, local.savedAt);
    invalidateAfterJotting(qc, jotting);
  } catch (error) {
    if (!keepJottingDraft(error)) drafts.removeIfUnchanged(key, local.savedAt);
  }
}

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
        switch (local.kind) {
          case "entry": {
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
            break;
          }
          case "review": {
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
            break;
          }
          case "jotting":
            await syncJotting(qc, local, key);
            break;
        }
      } catch {
        // Keep the device copy; we'll try again next time.
      }
    }
  } finally {
    running = false;
  }
}
