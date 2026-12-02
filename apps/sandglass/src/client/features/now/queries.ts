/**
 * Server state for the Now screen (TanStack Query) and the punch actions.
 * Punches go through the outbox (outbox.ts) so they survive going offline;
 * everything else is a plain request.
 */

import { type QueryClient, useQuery } from "@tanstack/react-query";
import type { AbsenceDto, WorkDayDto } from "../../../shared/api/common";
import type { NowDto, PunchResultDto } from "../../../shared/api/now";
import { clientIdOfPending, isPendingGap, isPendingId } from "../../../shared/now/optimistic";
import type {
  AbsenceNoteInput,
  ResolveReviewInput,
  ShortfallInput,
} from "../../../shared/schemas/now";
import { api } from "../../lib/api";
import { invalidateDayData, keys } from "../../lib/queries";
import { amendPunch, idle, isQueued, resultOf, withdrawPunch } from "./outbox";

/** GET /now: refreshed every minute and on focus, so other devices' punches show up. */
export function useNow() {
  return useQuery({
    queryKey: keys.now,
    queryFn: () => api<NowDto>("GET", "/now"),
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
  });
}

function applied(qc: QueryClient, result: PunchResultDto): PunchResultDto {
  qc.setQueryData<NowDto>(keys.now, result.now);
  invalidateDayData(qc);
  return result;
}

/**
 * Undo a punch (the toast's button). A punch still waiting in the outbox
 * is simply withdrawn; one the server has applied is reversed there.
 */
export async function undoPunch(qc: QueryClient, clientId: string): Promise<void> {
  if (withdrawPunch(clientId)) return;
  await idle();
  if (withdrawPunch(clientId)) return;
  const result = await resultOf(clientId);
  if (!result) return; // refused or withdrawn: nothing to undo
  applied(qc, await api<PunchResultDto>("POST", "/punch/undo", { clientId }));
}

export async function resolveReview(
  qc: QueryClient,
  input: ResolveReviewInput,
): Promise<PunchResultDto> {
  return applied(qc, await api<PunchResultDto>("POST", "/punch/resolve-review", input));
}

/**
 * Tag and note of an absence. For an absence a queued punch is about to
 * create, the tag rides along with the punch; otherwise it waits for the
 * punch's answer to learn the absence's id.
 */
export async function saveAbsenceNote(
  qc: QueryClient,
  absenceId: string,
  input: AbsenceNoteInput,
): Promise<void> {
  let id = absenceId;
  if (isPendingId(absenceId)) {
    const clientId = clientIdOfPending(absenceId);
    const changes = {
      ...(input.tagId !== undefined ? { tagId: input.tagId } : {}),
      ...(input.note !== undefined ? { note: input.note } : {}),
    };
    const rides = !isPendingGap(absenceId);
    if (rides && amendPunch(clientId, changes)) return;
    await idle();
    if (rides && amendPunch(clientId, changes)) return;
    if (isQueued(clientId)) throw new Error("You're offline. Tag it once you're back.");
    const result = await resultOf(clientId);
    if (!result?.absenceId) throw new Error("That break wasn't saved, so it can't be tagged.");
    id = result.absenceId;
  }
  await api<AbsenceDto>("PATCH", `/now/absences/${id}`, input);
  invalidateDayData(qc);
}

/** "Left early": the shortfall's tag and note. Waits for a queued Done to land first. */
export async function saveShortfall(
  qc: QueryClient,
  date: string,
  input: ShortfallInput,
  doneClientId: string | null,
): Promise<void> {
  if (doneClientId && isQueued(doneClientId)) {
    await idle();
    if (isQueued(doneClientId)) throw new Error("You're offline. Add the reason once you're back.");
    if (!(await resultOf(doneClientId))) throw new Error("Done for today wasn't saved.");
  }
  await api<WorkDayDto>("PATCH", `/now/days/${date}/shortfall`, input);
  invalidateDayData(qc);
}
