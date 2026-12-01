/**
 * Sends writing kept on this device (written offline, or left after a
 * failed save) to the server: once the signed-in user is known, whenever
 * the browser comes back online, and when a screen keeps something on the
 * device while still online (a lost response). Only that user's own drafts
 * are sent, and only while they are still the one signed in; a device copy
 * is only sent if it is newer than the server's.
 *
 * Jottings are created, never overwritten: PUT is create-if-absent under the
 * draft's own id, so a replay after a lost response can't duplicate one. A
 * jotting deleted on the device is deleted on the server too (its create may
 * already have landed).
 */

import type { QueryClient } from "@tanstack/react-query";
import type { DayDto, MeDto, ReviewDetailDto } from "../../shared/api";
import { ApiError, api } from "./api";
import { keepJottingDraft } from "./jottings";
import { draftKey, drafts, type LocalDraft, localWins } from "./local-drafts";
import {
  createJotting,
  deleteJotting,
  invalidateAfterEntry,
  invalidateAfterJotting,
  invalidateAfterReview,
  keys,
  saveEntry,
  saveReview,
} from "./queries";

let running = false;
/** A sync was asked for while one ran: go round once more afterwards. */
let again = false;

type JottingDraft = Extract<LocalDraft, { kind: "jotting" }>;
type JottingDeleteDraft = Extract<LocalDraft, { kind: "jottingDelete" }>;

async function syncJotting(qc: QueryClient, local: JottingDraft, key: string): Promise<void> {
  // Deleted on the device since the list was read: don't bring it back.
  if (!drafts.get(key)) return;
  try {
    const { input } = local;
    const { jotting } = await createJotting(local.id, {
      text: input.text,
      occurredAt: local.occurredAt,
      private: input.private,
    });
    // Write the server copy into the lists before dropping the device copy,
    // so the row doesn't flicker out and back.
    invalidateAfterJotting(qc, jotting);
    drafts.removeIfUnchanged(key, local.savedAt);
  } catch (error) {
    if (!keepJottingDraft(error)) drafts.removeIfUnchanged(key, local.savedAt);
  }
}

async function syncJottingDelete(
  qc: QueryClient,
  local: JottingDeleteDraft,
  key: string,
): Promise<void> {
  try {
    await deleteJotting(local.id);
  } catch (error) {
    // Already gone is what we wanted.
    if (!(error instanceof ApiError && error.status === 404)) {
      if (!keepJottingDraft(error)) drafts.removeIfUnchanged(key, local.savedAt);
      return;
    }
  }
  invalidateAfterJotting(qc, { id: local.id, date: local.date }, true);
  drafts.removeIfUnchanged(key, local.savedAt);
}

export async function syncLocalDrafts(qc: QueryClient, userId: string): Promise<void> {
  if (!navigator.onLine) return;
  if (running) {
    again = true;
    return;
  }
  running = true;
  // Stop if someone else signs in (or the session ends) part-way through.
  const stillSignedIn = () => qc.getQueryData<MeDto | null>(keys.me)?.user.id === userId;
  try {
    do {
      again = false;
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
            case "jottingDelete":
              await syncJottingDelete(qc, local, key);
              break;
          }
        } catch {
          // Keep the device copy; we'll try again next time.
        }
      }
    } while (again && navigator.onLine);
  } finally {
    running = false;
    again = false;
  }
}
