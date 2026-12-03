/**
 * Server state: query keys, queries and mutations (TanStack Query).
 * Components never call `api()` directly; they go through these hooks so
 * cache keys and invalidation rules live in one place.
 */

import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CoachMemoryDto,
  CoachMemoryItemDto,
  CoachNoteDto,
  CoachSentDto,
  CoachStateDto,
  DayDto,
  EntryDto,
  ExperimentDto,
  InsightsDto,
  JottingDto,
  JottingSavedDto,
  MeDto,
  PublicConfigDto,
  PushDeviceDto,
  ReviewDetailDto,
  ReviewDto,
  ReviewSummaryDto,
  SearchResultDto,
  SettingsDto,
  TodayDto,
} from "../../shared/api";
import type { EntryType, PeriodType } from "../../shared/domain";
import type {
  AcceptExperimentInput,
  CheckinInput,
  CreateJottingInput,
  PushSubscribeInput,
  RequestCoachNoteInput,
  SaveEntryInput,
  SaveReviewInput,
  TalkToResponseInput,
  UpdateCoachSettingsInput,
  UpdateExperimentInput,
  UpdateJottingInput,
  UpdateSettingsInput,
} from "../../shared/schemas";
import { ApiError, api } from "./api";
import { forgetPreviousUser } from "./user-switch";

export const keys = {
  config: ["config"] as const,
  me: ["me"] as const,
  today: ["today"] as const,
  day: (date: string) => ["day", date] as const,
  entries: (from: string, to: string) => ["entries", from, to] as const,
  jottings: (from: string, to: string) => ["jottings", from, to] as const,
  search: (q: string) => ["search", q] as const,
  reviews: (type: PeriodType) => ["reviews", type] as const,
  review: (type: PeriodType, key: string) => ["review", type, key] as const,
  insights: ["insights"] as const,
  devices: ["push-devices"] as const,
  coachNotes: (scope: string) => ["coach-notes", scope] as const,
  coachSent: (id: string) => ["coach-sent", id] as const,
  experiments: ["experiments"] as const,
  memory: ["coach-memory"] as const,
};

/** Scope strings for GET /coach/notes. */
export const noteScope = {
  day: (date: string) => `date=${date}`,
  period: (type: PeriodType, key: string) => `period=${type}:${key}`,
};

/* ── Session and settings ─────────────────────────────────────────────── */

export function useConfig() {
  return useQuery({
    queryKey: keys.config,
    queryFn: () => api<PublicConfigDto>("GET", "/config"),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * The signed-in user with settings and coach state, or `null` when signed
 * out. When the answer is for someone other than the last user this browser
 * saw (a sign-in elsewhere in the suite), the previous user's cached data is
 * dropped first.
 */
export function useMe() {
  const qc = useQueryClient();
  return useQuery({
    queryKey: keys.me,
    queryFn: async (): Promise<MeDto | null> => {
      let me: MeDto;
      try {
        me = await api<MeDto>("GET", "/me");
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
      await forgetPreviousUser(qc, me.user.id, keys.me[0]);
      return me;
    },
    staleTime: 60_000,
  });
}

/** The signed-in MeDto; only call below RequireAuth. */
export function useMeData(): MeDto {
  const { data } = useMe();
  if (!data) throw new Error("useMeData() used outside RequireAuth");
  return data;
}

function setSettings(qc: QueryClient, settings: SettingsDto) {
  qc.setQueryData<MeDto | null>(keys.me, (me) => (me ? { ...me, settings } : me));
}

function setCoach(qc: QueryClient, coach: CoachStateDto) {
  qc.setQueryData<MeDto | null>(keys.me, (me) => (me ? { ...me, coach } : me));
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSettingsInput) => api<SettingsDto>("PATCH", "/settings", input),
    onSuccess: (settings) => {
      setSettings(qc, settings);
      // Working days and time zone change what Today shows.
      void qc.invalidateQueries({ queryKey: keys.today });
    },
  });
}

export function useMarkOnboarded() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<SettingsDto>("POST", "/settings/onboarded"),
    onSuccess: (settings) => setSettings(qc, settings),
  });
}

/* ── Days and entries ─────────────────────────────────────────────────── */

export function useToday() {
  return useQuery({
    queryKey: keys.today,
    queryFn: () => api<TodayDto>("GET", "/today"),
    refetchOnWindowFocus: true,
  });
}

export function useDay(date: string | null) {
  return useQuery({
    queryKey: keys.day(date ?? ""),
    queryFn: () => api<DayDto>("GET", `/days/${date}`),
    enabled: date !== null,
  });
}

export function useEntries(from: string, to: string) {
  return useQuery({
    queryKey: keys.entries(from, to),
    queryFn: () =>
      api<EntryDto[]>(
        "GET",
        `/entries?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
  });
}

export function useSearch(q: string) {
  return useQuery({
    queryKey: keys.search(q),
    // Entries and jottings (GET /entries/search stays entries-only).
    queryFn: () => api<SearchResultDto[]>("GET", `/search?q=${encodeURIComponent(q)}`),
    enabled: q.trim().length >= 2,
    staleTime: 30_000,
  });
}

export function saveEntry(date: string, type: EntryType, input: SaveEntryInput) {
  return api<EntryDto>("PUT", `/days/${date}/${type}`, input);
}

/** After an entry is saved: everything that summarises entries is stale. */
export function invalidateAfterEntry(qc: QueryClient, entry: EntryDto) {
  qc.setQueryData<DayDto>(keys.day(entry.date), (day) =>
    day ? { ...day, [entry.type]: entry } : day,
  );
  void qc.invalidateQueries({ queryKey: keys.today });
  void qc.invalidateQueries({ queryKey: ["entries"] });
  void qc.invalidateQueries({ queryKey: ["search"] });
  void qc.invalidateQueries({ queryKey: keys.insights });
  void qc.invalidateQueries({ queryKey: ["review"] });
}

export function useDeleteEntry() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ date, type }: { date: string; type: EntryType }) =>
      api<void>("DELETE", `/days/${date}/${type}`),
    onSuccess: (_v, { date }) => {
      void qc.invalidateQueries({ queryKey: keys.day(date) });
      void qc.invalidateQueries({ queryKey: keys.today });
      void qc.invalidateQueries({ queryKey: ["entries"] });
      void qc.invalidateQueries({ queryKey: keys.insights });
    },
  });
}

/* ── Jottings ─────────────────────────────────────────────────────────── */

export function useJottings(from: string, to: string) {
  return useQuery({
    queryKey: keys.jottings(from, to),
    queryFn: () =>
      api<JottingDto[]>(
        "GET",
        `/jottings?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
      ),
  });
}

/** Create-if-absent: replaying the same id returns the stored jotting. */
export function putJotting(id: string, input: CreateJottingInput) {
  return api<JottingSavedDto>("PUT", `/jottings/${id}`, input);
}

export function patchJotting(id: string, input: UpdateJottingInput) {
  return api<JottingSavedDto>("PATCH", `/jottings/${id}`, input);
}

/**
 * Creates a jotting under its client id. If the id was already created (an
 * earlier try landed but its response was lost) with other text or privacy,
 * since edited here, the server copy is brought up to date with one PATCH.
 */
export async function createJotting(
  id: string,
  input: { text: string; private: boolean; occurredAt?: number },
): Promise<JottingSavedDto> {
  const saved = await putJotting(id, input);
  const { jotting } = saved;
  if (jotting.text === input.text.trim() && jotting.private === input.private) return saved;
  try {
    return await patchJotting(id, { text: input.text, private: input.private });
  } catch (error) {
    // Out of the editing window by now: keep what the server has.
    if (error instanceof ApiError && error.code === "jotting_too_old") return saved;
    throw error;
  }
}

export function deleteJotting(id: string) {
  return api<void>("DELETE", `/jottings/${id}`);
}

function upsertJotting(list: readonly JottingDto[], j: JottingDto): JottingDto[] {
  return [...list.filter((x) => x.id !== j.id), j].sort((a, b) => a.occurredAt - b.occurredAt);
}

/**
 * After a jotting is saved, edited or deleted: write it into Today and its
 * day (only when Today still shows that date: a tab left open across 04:00
 * would otherwise show it on the wrong day), and mark what lists or was
 * built from jottings stale.
 */
export function invalidateAfterJotting(
  qc: QueryClient,
  j: JottingDto | { id: string; date: string },
  removed = false,
) {
  const apply = (list: readonly JottingDto[]) =>
    removed || !("text" in j) ? list.filter((x) => x.id !== j.id) : upsertJotting(list, j);
  const today = qc.getQueryData<TodayDto>(keys.today);
  if (today && today.date === j.date) {
    qc.setQueryData<TodayDto>(keys.today, { ...today, jottings: apply(today.jottings) });
  } else {
    void qc.invalidateQueries({ queryKey: keys.today });
  }
  qc.setQueryData<DayDto>(keys.day(j.date), (day) =>
    day ? { ...day, jottings: apply(day.jottings) } : day,
  );
  void qc.invalidateQueries({ queryKey: ["jottings"] });
  void qc.invalidateQueries({ queryKey: ["search"] });
  void qc.invalidateQueries({ queryKey: ["review"] });
  void qc.invalidateQueries({ queryKey: ["coach-notes"] });
}

export function useSaveJotting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: { id: string; text: string; private: boolean }) =>
      createJotting(id, input),
    // Fail at once when offline (not pause), so the composer can keep it on the device.
    networkMode: "always",
    onSuccess: (saved) => invalidateAfterJotting(qc, saved.jotting),
  });
}

export function usePatchJotting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: UpdateJottingInput & { id: string }) => patchJotting(id, input),
    networkMode: "always",
    onSuccess: (saved) => invalidateAfterJotting(qc, saved.jotting),
  });
}

export function useDeleteJotting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (j: { id: string; date: string }) => deleteJotting(j.id),
    networkMode: "always",
    onSuccess: (_v, j) => invalidateAfterJotting(qc, j, true),
  });
}

/* ── Reviews ──────────────────────────────────────────────────────────── */

export function useReviews(type: PeriodType, enabled = true) {
  return useQuery({
    queryKey: keys.reviews(type),
    queryFn: () => api<ReviewSummaryDto[]>("GET", `/reviews?type=${type}`),
    enabled,
  });
}

export function useReview(type: PeriodType, key: string) {
  return useQuery({
    queryKey: keys.review(type, key),
    queryFn: () => api<ReviewDetailDto>("GET", `/reviews/${type}/${key}`),
  });
}

export function saveReview(type: PeriodType, key: string, input: SaveReviewInput) {
  return api<ReviewDto>("PUT", `/reviews/${type}/${key}`, input);
}

export function invalidateAfterReview(qc: QueryClient, review: ReviewDto) {
  qc.setQueryData<ReviewDetailDto>(keys.review(review.periodType, review.periodKey), (detail) =>
    detail ? { ...detail, review } : detail,
  );
  void qc.invalidateQueries({ queryKey: keys.reviews(review.periodType) });
  void qc.invalidateQueries({ queryKey: keys.today });
}

/**
 * Skip one period's review from Today ("not this one"), or undo that. The
 * caller refreshes Today (refreshToday) once it has put its own line or
 * card in place, so the card never blinks out in between.
 */
export function useSkipReview() {
  return useMutation({
    mutationFn: ({ type, key, skip }: { type: PeriodType; key: string; skip: boolean }) =>
      api<void>(skip ? "PUT" : "DELETE", `/reviews/${type}/${key}/skip`),
  });
}

export function refreshToday(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: keys.today });
}

/* ── Insights ─────────────────────────────────────────────────────────── */

export function useInsights() {
  return useQuery({
    queryKey: keys.insights,
    queryFn: () => api<InsightsDto>("GET", "/insights"),
  });
}

/* ── Push ─────────────────────────────────────────────────────────────── */

export function usePushDevices() {
  return useQuery({
    queryKey: keys.devices,
    queryFn: () => api<PushDeviceDto[]>("GET", "/push/subscriptions"),
  });
}

export function registerPushDevice(input: PushSubscribeInput) {
  return api<PushDeviceDto>("POST", "/push/subscriptions", input);
}

export function unregisterPushDevice(endpoint: string) {
  return api<void>("DELETE", "/push/subscriptions", { endpoint });
}

export function useRemoveDevice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (endpoint: string) => unregisterPushDevice(endpoint),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.devices }),
  });
}

export function useSendTestPush() {
  return useMutation({
    mutationFn: () => api<{ sent: number }>("POST", "/push/test"),
  });
}

/* ── Coach ────────────────────────────────────────────────────────────── */

export function useSetCoachKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (apiKey: string) => api<CoachStateDto>("PUT", "/coach/key", { apiKey }),
    onSuccess: (coach) => setCoach(qc, coach),
  });
}

export function useRemoveCoachKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<CoachStateDto>("DELETE", "/coach/key"),
    onSuccess: (coach) => setCoach(qc, coach),
  });
}

export function useUpdateCoachSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateCoachSettingsInput) =>
      api<CoachStateDto>("PATCH", "/coach/settings", input),
    onSuccess: (coach) => setCoach(qc, coach),
  });
}

export function useCoachNotes(scope: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.coachNotes(scope),
    queryFn: () => api<CoachNoteDto[]>("GET", `/coach/notes?${scope}`),
    enabled,
  });
}

/** Generates (or returns) a note; `null` when the input was too thin to call the model (204). */
export async function requestCoachNote(input: RequestCoachNoteInput): Promise<CoachNoteDto | null> {
  return (await api<CoachNoteDto | undefined>("POST", "/coach/notes", input)) ?? null;
}

export function useCoachSent(noteId: string, enabled: boolean) {
  return useQuery({
    queryKey: keys.coachSent(noteId),
    queryFn: () => api<CoachSentDto>("GET", `/coach/notes/${noteId}/sent`),
    enabled,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

export function useDeleteCoachNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (noteId: string) => api<void>("DELETE", `/coach/notes/${noteId}`),
    onSuccess: (_v, noteId) => {
      qc.setQueriesData<CoachNoteDto[]>({ queryKey: ["coach-notes"] }, (notes) =>
        notes?.filter((n) => n.id !== noteId),
      );
      void qc.invalidateQueries({ queryKey: ["coach-notes"] });
    },
  });
}

export function useExperiments(enabled = true) {
  return useQuery({
    queryKey: keys.experiments,
    queryFn: () => api<ExperimentDto[]>("GET", "/coach/experiments"),
    enabled,
  });
}

function useExperimentMutation<TVars>(fn: (vars: TVars) => Promise<ExperimentDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.experiments });
      void qc.invalidateQueries({ queryKey: keys.memory });
    },
  });
}

export const useAcceptExperiment = () =>
  useExperimentMutation((input: AcceptExperimentInput) =>
    api<ExperimentDto>("POST", "/coach/experiments", input),
  );

export const useUpdateExperiment = () =>
  useExperimentMutation(({ id, ...input }: UpdateExperimentInput & { id: string }) =>
    api<ExperimentDto>("PATCH", `/coach/experiments/${id}`, input),
  );

export const useCheckin = () =>
  useExperimentMutation(({ id, ...input }: CheckinInput & { id: string }) =>
    api<ExperimentDto>("POST", `/coach/experiments/${id}/checkins`, input),
  );

export function useTalkToResponse() {
  return useMutation({
    mutationFn: ({ noteId, ...input }: TalkToResponseInput & { noteId: string }) =>
      api<void>("POST", `/coach/talk-to/${noteId}`, input),
  });
}

export function useCoachMemory(enabled = true) {
  return useQuery({
    queryKey: keys.memory,
    queryFn: () => api<CoachMemoryDto>("GET", "/coach/memory"),
    enabled,
  });
}

export function useUpdateMemory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, text }: { id: string; text: string }) =>
      api<CoachMemoryItemDto>("PATCH", `/coach/memory/${id}`, { text }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.memory }),
  });
}

export function useDeleteMemory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<void>("DELETE", `/coach/memory/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.memory }),
  });
}

export function useDeleteCoachData() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("DELETE", "/coach/data"),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ["coach-notes"] });
      void qc.invalidateQueries({ queryKey: keys.memory });
      void qc.invalidateQueries({ queryKey: keys.experiments });
      void qc.invalidateQueries({ queryKey: keys.me });
    },
  });
}

/* ── Your data ────────────────────────────────────────────────────────── */

export function useDeleteAllData() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("DELETE", "/data"),
    onSuccess: () => {
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
      void qc.invalidateQueries({ queryKey: keys.me });
    },
  });
}
