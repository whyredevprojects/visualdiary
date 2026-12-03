/**
 * Server state shared by every feature (TanStack Query).
 *
 * Rules for feature slices:
 * - Every query key comes from `keys` below. Feature hooks live
 *   in src/client/features/<slice>/queries.ts.
 * - Components never call `api()` directly; they go through hooks.
 * - After any write that changes day data (punch, edit, override, tag
 *   rename/merge), call `invalidateDayData(qc)` so Now, History,
 *   Timesheet and Stats all refresh.
 */

import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { MeDto, PublicConfigDto, SettingsDto, TagDto, WorkDayDto } from "../../shared/api";
import type { UpdateSettingsInput } from "../../shared/schemas/settings";
import { ApiError, api, query } from "./api";
import { forgetPreviousUser } from "./user-switch";

export const keys = {
  config: ["config"] as const,
  me: ["me"] as const,
  tags: ["tags"] as const,
  /** GET /tags/usage: use counts and lost time per tag (under `tags`, so it refreshes with them). */
  tagUsage: ["tags", "usage"] as const,
  /** GET /allowances. */
  allowances: ["allowances"] as const,
  /** GET /now. */
  now: ["now"] as const,
  /** GET /days?from&to. */
  days: (from: string, to: string) => ["days", from, to] as const,
  /** GET /days/:date. */
  day: (date: string) => ["day", date] as const,
  /** GET /timesheet/:periodStart. */
  timesheet: (periodStart: string) => ["timesheet", periodStart] as const,
  /** GET /stats?range&key. */
  stats: (range: string, key: string) => ["stats", range, key] as const,
  /** GET /push/subscriptions. */
  devices: ["push-devices"] as const,
};

/** Everything derived from punches, edits, overrides or tags (tag use counts included). */
export function invalidateDayData(qc: QueryClient): void {
  for (const prefix of ["now", "days", "day", "timesheet", "stats"]) {
    void qc.invalidateQueries({ queryKey: [prefix] });
  }
  // Use counts: stale, but not refetched while shown, so the step-out
  // sheet's chips (most used first) don't jump under a finger. Tags and
  // Stats refetch them when they mount.
  void qc.invalidateQueries({ queryKey: keys.tagUsage, refetchType: "none" });
}

/* ── Session and settings ─────────────────────────────────────────────── */

export function useConfig() {
  return useQuery({
    queryKey: keys.config,
    queryFn: () => api<PublicConfigDto>("GET", "/config"),
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/** The signed-in user with settings and allowances, or `null` when signed out. */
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
      // A sign-in elsewhere in the suite as someone else: drop their cache first.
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

export function setSettings(qc: QueryClient, settings: SettingsDto): void {
  qc.setQueryData<MeDto | null>(keys.me, (me) => (me ? { ...me, settings } : me));
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: UpdateSettingsInput) => api<SettingsDto>("PATCH", "/settings", input),
    onSuccess: (settings) => {
      setSettings(qc, settings);
      // Schedule, zone and display change what every screen shows.
      invalidateDayData(qc);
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

/* ── Tags and days ─────────────────────────────────────────────────────── */

/** All tags, archived included, in display order. */
export function useTags() {
  return useQuery({
    queryKey: keys.tags,
    queryFn: () => api<TagDto[]>("GET", "/tags"),
    staleTime: 5 * 60_000,
  });
}

/** Every date in [from, to] (inclusive). */
export function useDays(from: string, to: string, enabled = true) {
  return useQuery({
    queryKey: keys.days(from, to),
    queryFn: () => api<WorkDayDto[]>("GET", `/days${query({ from, to })}`),
    enabled,
  });
}

export function useDay(date: string | null) {
  return useQuery({
    queryKey: keys.day(date ?? ""),
    queryFn: () => api<WorkDayDto>("GET", `/days/${date}`),
    enabled: date !== null,
  });
}
