/** Settings slice server state: allowances, push devices, account data. */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AllowanceDto, PushDeviceDto, PushTestResultDto } from "../../../shared/api/settings";
import type {
  CreateAllowanceInput,
  PushSubscribeInput,
  UpdateAllowanceInput,
} from "../../../shared/schemas/settings";
import { api } from "../../lib/api";
import { keys } from "../../lib/queries";

/** All allowances, archived included (settings_pwa's own key; not day data). */
export const allowancesKey = keys.allowances;

export function useAllowances() {
  return useQuery({
    queryKey: allowancesKey,
    queryFn: () => api<AllowanceDto[]>("GET", "/allowances"),
  });
}

function useAllowanceInvalidation() {
  const qc = useQueryClient();
  return () => {
    void qc.invalidateQueries({ queryKey: allowancesKey });
    // MeDto carries the active allowances (Now's Lunch button reads them).
    void qc.invalidateQueries({ queryKey: keys.me });
  };
}

export function useCreateAllowance() {
  const invalidate = useAllowanceInvalidation();
  return useMutation({
    mutationFn: (input: CreateAllowanceInput) => api<AllowanceDto>("POST", "/allowances", input),
    onSuccess: invalidate,
  });
}

export function useUpdateAllowance() {
  const invalidate = useAllowanceInvalidation();
  return useMutation({
    mutationFn: ({ id, ...input }: UpdateAllowanceInput & { id: string }) =>
      api<AllowanceDto>("PATCH", `/allowances/${encodeURIComponent(id)}`, input),
    onSuccess: invalidate,
  });
}

export function useArchiveAllowance() {
  const invalidate = useAllowanceInvalidation();
  return useMutation({
    mutationFn: (id: string) => api<void>("DELETE", `/allowances/${encodeURIComponent(id)}`),
    onSuccess: invalidate,
  });
}

/* ── Push devices ─────────────────────────────────────────────────────── */

export function registerPushDevice(input: PushSubscribeInput) {
  return api<PushDeviceDto>("POST", "/push/subscriptions", input);
}

export function unregisterPushDevice(endpoint: string) {
  return api<void>("DELETE", "/push/subscriptions", { endpoint });
}

export function usePushDevices() {
  return useQuery({
    queryKey: keys.devices,
    queryFn: () => api<PushDeviceDto[]>("GET", "/push/subscriptions"),
  });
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
    mutationFn: () => api<PushTestResultDto>("POST", "/push/test"),
  });
}

/* ── Account data ─────────────────────────────────────────────────────── */

export function useDeleteAllData() {
  return useMutation({
    mutationFn: () => api<void>("DELETE", "/data", { confirm: "delete" }),
  });
}
