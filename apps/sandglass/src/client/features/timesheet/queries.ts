/**
 * Server state for the timesheet, history and day editing (TanStack Query).
 * Every write that changes a day calls invalidateDayData, so Now, History,
 * Timesheet and Stats all refresh.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { WorkDayDto } from "../../../shared/api";
import {
  CONFIRM_SUBMITTED_PARAM,
  type SubmissionDto,
  type TimesheetDto,
} from "../../../shared/api/timesheet";
import { api, type Method } from "../../lib/api";
import { invalidateDayData, keys } from "../../lib/queries";

export function useTimesheet(periodStart: string | null) {
  return useQuery({
    queryKey: keys.timesheet(periodStart ?? ""),
    queryFn: () => api<TimesheetDto>("GET", `/timesheet/${periodStart}`),
    enabled: periodStart !== null,
  });
}

export function useSetSubmitted(periodStart: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (submitted: boolean) =>
      api<SubmissionDto>(submitted ? "POST" : "DELETE", `/timesheet/${periodStart}/submitted`),
    onSuccess: (result) => {
      qc.setQueryData<TimesheetDto>(keys.timesheet(periodStart), (ts) =>
        ts ? { ...ts, submittedAt: result.submittedAt } : ts,
      );
      void qc.invalidateQueries({ queryKey: keys.timesheet(periodStart) });
    },
  });
}

export interface DayWrite {
  method: Exclude<Method, "GET">;
  /** Path under /days/:date, e.g. "/segments" or "/absences/abc" ("" for the day). */
  path: string;
  body?: unknown;
  /** Set after the user confirmed changing a submitted period. */
  confirmSubmitted?: boolean;
}

/** Writes to one day; answers with the fresh WorkDayDto. */
export function useDayWrite(date: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (w: DayWrite) =>
      api<WorkDayDto>(
        w.method,
        `/days/${date}${w.path}${w.confirmSubmitted ? `?${CONFIRM_SUBMITTED_PARAM}=1` : ""}`,
        w.body,
      ),
    onSuccess: (day) => {
      qc.setQueryData(keys.day(date), day);
      invalidateDayData(qc);
    },
  });
}
