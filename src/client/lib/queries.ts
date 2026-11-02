/**
 * Server state: query keys, queries and mutations (TanStack Query).
 * Components never call `api()` directly; they go through these hooks so
 * cache keys and invalidation rules live in one place.
 */

import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  BoardDto,
  EntryDto,
  InvitePreviewDto,
  LinkDto,
  MeDto,
  SprintDto,
  TeamDetailDto,
} from "../../shared/api-types";
import type { TeamRole } from "../../shared/domain";
import type {
  CreateEntryInput,
  CreateLinkInput,
  CreateSprintInput,
  UpdateEntryInput,
  UpdateSprintInput,
} from "../../shared/schemas";
import { ApiError, api } from "./api";

export const keys = {
  me: ["me"] as const,
  team: (teamId: string) => ["team", teamId] as const,
  sprints: (teamId: string) => ["team", teamId, "sprints"] as const,
  board: (sprintId: string) => ["board", sprintId] as const,
  invite: (code: string) => ["invite", code] as const,
};

/* ── Session ─────────────────────────────────────────────────────────── */

/** The signed-in user and their teams, or `null` when signed out. */
export function useMe() {
  return useQuery({
    queryKey: keys.me,
    queryFn: async (): Promise<MeDto | null> => {
      try {
        return await api<MeDto>("GET", "/me");
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 60_000,
  });
}

/* ── Teams ───────────────────────────────────────────────────────────── */

export function useTeam(teamId: string) {
  return useQuery({
    queryKey: keys.team(teamId),
    queryFn: () => api<TeamDetailDto>("GET", `/teams/${teamId}`),
  });
}

function useTeamMutation<TVars>(teamId: string, fn: (vars: TVars) => Promise<TeamDetailDto>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: (team) => {
      qc.setQueryData(keys.team(teamId), team);
      void qc.invalidateQueries({ queryKey: keys.me });
    },
  });
}

export function useCreateTeam() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api<TeamDetailDto>("POST", "/teams", { name }),
    onSuccess: (team) => {
      qc.setQueryData(keys.team(team.id), team);
      void qc.invalidateQueries({ queryKey: keys.me });
    },
  });
}

export const useRenameTeam = (teamId: string) =>
  useTeamMutation(teamId, (name: string) =>
    api<TeamDetailDto>("PATCH", `/teams/${teamId}`, { name }),
  );

export const useRotateInvite = (teamId: string) =>
  useTeamMutation(teamId, () => api<TeamDetailDto>("POST", `/teams/${teamId}/invite-code`));

export const useSetMemberRole = (teamId: string) =>
  useTeamMutation(teamId, ({ userId, role }: { userId: string; role: TeamRole }) =>
    api<TeamDetailDto>("PATCH", `/teams/${teamId}/members/${userId}`, { role }),
  );

export function useRemoveMember(teamId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api<void>("DELETE", `/teams/${teamId}/members/${userId}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: keys.team(teamId) });
      void qc.invalidateQueries({ queryKey: keys.me });
    },
  });
}

export function useDeleteTeam(teamId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("DELETE", `/teams/${teamId}`),
    onSuccess: () => {
      qc.removeQueries({ queryKey: keys.team(teamId) });
      void qc.invalidateQueries({ queryKey: keys.me });
    },
  });
}

/* ── Invites ─────────────────────────────────────────────────────────── */

export function useInvite(code: string) {
  return useQuery({
    queryKey: keys.invite(code),
    queryFn: () => api<InvitePreviewDto>("GET", `/invites/${code}`),
    retry: false,
  });
}

export function useAcceptInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (code: string) => api<InvitePreviewDto>("POST", `/invites/${code}/accept`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.me }),
  });
}

/* ── Sprints ─────────────────────────────────────────────────────────── */

export function useSprints(teamId: string) {
  return useQuery({
    queryKey: keys.sprints(teamId),
    queryFn: () => api<SprintDto[]>("GET", `/teams/${teamId}/sprints`),
  });
}

export function useCreateSprint(teamId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateSprintInput) =>
      api<SprintDto>("POST", `/teams/${teamId}/sprints`, input),
    onSuccess: () => void qc.invalidateQueries({ queryKey: keys.sprints(teamId) }),
  });
}

export function useUpdateSprint(teamId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ sprintId, ...input }: UpdateSprintInput & { sprintId: string }) =>
      api<SprintDto>("PATCH", `/sprints/${sprintId}`, input),
    onSuccess: (sprint) => {
      void qc.invalidateQueries({ queryKey: keys.sprints(teamId) });
      void qc.invalidateQueries({ queryKey: keys.board(sprint.id) });
    },
  });
}

export function useDeleteSprint(teamId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (sprintId: string) => api<void>("DELETE", `/sprints/${sprintId}`),
    onSuccess: (_void, sprintId) => {
      qc.removeQueries({ queryKey: keys.board(sprintId) });
      void qc.invalidateQueries({ queryKey: keys.sprints(teamId) });
    },
  });
}

/* ── Board: entries & links ──────────────────────────────────────────── */

export function useBoard(sprintId: string) {
  return useQuery({
    queryKey: keys.board(sprintId),
    queryFn: () => api<BoardDto>("GET", `/sprints/${sprintId}/board`),
    // Teammates log throughout the day; keep the board reasonably fresh.
    refetchInterval: 30_000,
  });
}

/**
 * Board mutations update the cached board optimistically so dragging and
 * editing feel instant.
 *
 * - On error, only the failed change is undone (`rollback`), so other edits
 *   still in flight keep their optimistic state.
 * - The board is re-fetched once the *last* in-flight board mutation
 *   settles; an earlier refetch could briefly undo a later optimistic edit.
 */
function useBoardMutation<TVars, TResult>(
  sprintId: string,
  mutationFn: (vars: TVars) => Promise<TResult>,
  optimistic: (board: BoardDto, vars: TVars) => BoardDto,
  rollback: (board: BoardDto, before: BoardDto, vars: TVars) => BoardDto,
) {
  const qc = useQueryClient();
  const key = keys.board(sprintId);
  const mutationKey = boardMutationKey(sprintId);
  return useMutation({
    mutationKey,
    mutationFn,
    onMutate: async (vars: TVars) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<BoardDto>(key);
      if (before) qc.setQueryData(key, optimistic(before, vars));
      return { before };
    },
    onError: (_error, vars, context) => {
      const before = context?.before;
      if (before)
        qc.setQueryData<BoardDto>(key, (board) => (board ? rollback(board, before, vars) : board));
    },
    onSettled: () => {
      // This mutation still counts as pending while its callbacks run.
      if (qc.isMutating({ mutationKey }) <= 1) invalidateBoard(qc, sprintId);
    },
  });
}

const boardMutationKey = (sprintId: string) => ["board-mutation", sprintId] as const;

/** Appends unless an item with the same id is already there (e.g. via polling). */
function appendUnique<T extends { id: string }>(items: readonly T[], item: T): T[] {
  return items.some((i) => i.id === item.id) ? [...items] : [...items, item];
}

function invalidateBoard(qc: QueryClient, sprintId: string) {
  void qc.invalidateQueries({ queryKey: keys.board(sprintId) });
  // Sprint lists carry sentiment counts.
  void qc.invalidateQueries({ queryKey: ["team"], predicate: (q) => q.queryKey[2] === "sprints" });
}

export function useCreateEntry(sprintId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateEntryInput) =>
      api<EntryDto>("POST", `/sprints/${sprintId}/entries`, input),
    onSuccess: (entry) => {
      qc.setQueryData<BoardDto>(keys.board(sprintId), (board) =>
        board ? { ...board, entries: appendUnique(board.entries, entry) } : board,
      );
      invalidateBoard(qc, sprintId);
    },
  });
}

export const useUpdateEntry = (sprintId: string) =>
  useBoardMutation(
    sprintId,
    ({ entryId, ...input }: UpdateEntryInput & { entryId: string }) =>
      api<EntryDto>("PATCH", `/entries/${entryId}`, input),
    (board, { entryId, ...input }) => ({
      ...board,
      entries: board.entries.map((e) => (e.id === entryId ? { ...e, ...definedOnly(input) } : e)),
    }),
    (board, before, { entryId }) => {
      const original = before.entries.find((e) => e.id === entryId);
      return {
        ...board,
        entries: board.entries.map((e) => (e.id === entryId && original ? original : e)),
      };
    },
  );

export const useDeleteEntry = (sprintId: string) =>
  useBoardMutation(
    sprintId,
    (entryId: string) => api<void>("DELETE", `/entries/${entryId}`),
    (board, entryId) => ({
      ...board,
      entries: board.entries.filter((e) => e.id !== entryId),
      links: board.links.filter((l) => l.fromEntryId !== entryId && l.toEntryId !== entryId),
    }),
    (board, before, entryId) => {
      const original = before.entries.find((e) => e.id === entryId);
      const touching = before.links.filter(
        (l) => l.fromEntryId === entryId || l.toEntryId === entryId,
      );
      return {
        ...board,
        entries: original ? appendUnique(board.entries, original) : board.entries,
        links: touching.reduce(appendUnique, board.links),
      };
    },
  );

export function useCreateLink(sprintId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: CreateLinkInput) =>
      api<LinkDto>("POST", `/sprints/${sprintId}/links`, input),
    onSuccess: (link) => {
      qc.setQueryData<BoardDto>(keys.board(sprintId), (board) =>
        board ? { ...board, links: appendUnique(board.links, link) } : board,
      );
      invalidateBoard(qc, sprintId);
    },
  });
}

export const useDeleteLink = (sprintId: string) =>
  useBoardMutation(
    sprintId,
    (linkId: string) => api<void>("DELETE", `/links/${linkId}`),
    (board, linkId) => ({ ...board, links: board.links.filter((l) => l.id !== linkId) }),
    (board, before, linkId) => {
      const original = before.links.find((l) => l.id === linkId);
      return original ? { ...board, links: appendUnique(board.links, original) } : board;
    },
  );

type Defined<T> = { [K in keyof T]?: Exclude<T[K], undefined> };

/** Drops `undefined` fields so a partial update can be spread safely. */
function definedOnly<T extends object>(value: T): Defined<T> {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as Defined<T>;
}
