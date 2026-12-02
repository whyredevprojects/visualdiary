/**
 * Server state for Stats and tag management. Tag writes
 * refresh the tag list and every day-derived view (names, colours and
 * merged rows show up on Now, History, Timesheet and Stats).
 */

import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { TagDto } from "../../../shared/api";
import type {
  CreateTagInput,
  StatsDto,
  StatsRange,
  TagUsageDto,
  UpdateTagInput,
} from "../../../shared/api/stats";
import { api, query } from "../../lib/api";
import { invalidateDayData, keys } from "../../lib/queries";

/** `key` "" asks for the range holding today. */
export function useStats(range: StatsRange, key: string) {
  return useQuery({
    queryKey: keys.stats(range, key),
    queryFn: () => api<StatsDto>("GET", `/stats${query({ range, key: key || undefined })}`),
    placeholderData: (prev) => prev,
  });
}

/** Under keys.tags, so every tag write refreshes it. */
const usageKey = keys.tagUsage;

export function useTagUsage() {
  return useQuery({
    queryKey: usageKey,
    queryFn: () => api<TagUsageDto[]>("GET", "/tags/usage"),
    staleTime: 30_000,
  });
}

function afterTagWrite(qc: QueryClient): void {
  void qc.invalidateQueries({ queryKey: keys.tags });
  invalidateDayData(qc);
}

export function useCreateTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateTagInput) => api<TagDto>("POST", "/tags", input),
    onSuccess: () => afterTagWrite(qc),
  });
}

export function useUpdateTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...input }: UpdateTagInput & { id: string }) =>
      api<TagDto>("PATCH", `/tags/${id}`, input),
    onSuccess: (tag) => {
      qc.setQueryData<TagDto[]>(keys.tags, (list) => list?.map((t) => (t.id === tag.id ? tag : t)));
      afterTagWrite(qc);
    },
  });
}

export function useReorderTags() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (ids: string[]) => api<TagDto[]>("PUT", "/tags/order", { ids }),
    onMutate: async (ids) => {
      await qc.cancelQueries({ queryKey: keys.tags, exact: true });
      const before = qc.getQueryData<TagDto[]>(keys.tags);
      if (before) {
        const rank = new Map(ids.map((id, i) => [id, i]));
        const next = [...before].sort(
          (a, b) => (rank.get(a.id) ?? ids.length) - (rank.get(b.id) ?? ids.length),
        );
        qc.setQueryData(keys.tags, next);
      }
      return { before };
    },
    onError: (_e, _ids, ctx) => {
      if (ctx?.before) qc.setQueryData(keys.tags, ctx.before);
    },
    onSuccess: (list) => {
      qc.setQueryData(keys.tags, list);
      afterTagWrite(qc);
    },
  });
}

export function useMergeTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ id, into }: { id: string; into: string }) =>
      api<TagDto[]>("POST", `/tags/${id}/merge`, { into }),
    onSuccess: (list) => {
      qc.setQueryData(keys.tags, list);
      afterTagWrite(qc);
    },
  });
}
