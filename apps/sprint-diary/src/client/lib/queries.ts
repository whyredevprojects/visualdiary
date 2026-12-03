/**
 * Server state: query keys, queries and mutations (TanStack Query).
 * Components never call `api()` directly; they go through these hooks so
 * cache keys and invalidation rules live in one place.
 */

import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { noteSignedInUser } from "@workspace/accounts/client/core";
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
  const queryClient = useQueryClient();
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
      // One sign-in covers every Desk Drawer app, so the person can change
      // without a sign-out here (signed out and back in as someone else in
      // another app): drop what was cached for the previous one.
      if (noteSignedInUser(me.user.id)) {
        queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
      }
      return me;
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

/**
 * Drops a team from the cache *synchronously*, so that navigating home right
 * after leaving or deleting it can't bounce back into it from stale data.
 */
function forgetTeam(qc: QueryClient, teamId: string) {
  qc.setQueryData<MeDto | null>(keys.me, (me) =>
    me ? { ...me, teams: me.teams.filter((t) => t.id !== teamId) } : me,
  );
  qc.removeQueries({ queryKey: ["team", teamId] });
  void qc.invalidateQueries({ queryKey: keys.me });
}

export function useRemoveMember(teamId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (userId: string) => api<void>("DELETE", `/teams/${teamId}/members/${userId}`),
    onSuccess: (_void, userId) => {
      if (qc.getQueryData<MeDto | null>(keys.me)?.user.id === userId) {
        forgetTeam(qc, teamId); // the viewer left
      } else {
        void qc.invalidateQueries({ queryKey: keys.team(teamId) });
      }
    },
  });
}

export function useDeleteTeam(teamId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<void>("DELETE", `/teams/${teamId}`),
    onSuccess: () => forgetTeam(qc, teamId),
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

const boardMutationKey = (sprintId: string) => ["board-mutation", sprintId] as const;

export function useBoard(sprintId: string) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: keys.board(sprintId),
    queryFn: () => api<BoardDto>("GET", `/sprints/${sprintId}/board`),
    // Teammates log throughout the day; keep the board reasonably fresh, but
    // don't poll while edits are in flight: a poll would return pre-edit
    // data and briefly undo them on screen. The last edit to settle
    // re-fetches (settleBoard), which also restarts the interval.
    refetchInterval: () =>
      qc.isMutating({ mutationKey: boardMutationKey(sprintId) }) > 0 ? false : 30_000,
  });
}

/** Re-sync once the last in-flight board mutation has settled. */
function settleBoard(qc: QueryClient, sprintId: string) {
  // The settling mutation still counts as pending while its callbacks run.
  if (qc.isMutating({ mutationKey: boardMutationKey(sprintId) }) > 1) return;
  void qc.invalidateQueries({ queryKey: keys.board(sprintId) });
  // Sprint lists carry sentiment counts.
  void qc.invalidateQueries({ queryKey: ["team"], predicate: (q) => q.queryKey[2] === "sprints" });
}

/**
 * Board mutations update the cached board optimistically so dragging and
 * editing feel instant. On error only the failed change is undone
 * (`rollback`), so other edits still in flight keep their optimistic state,
 * and the failure is reported as a toast (the dialog may already be gone).
 */
function useBoardMutation<TVars, TResult>(
  sprintId: string,
  mutationFn: (vars: TVars) => Promise<TResult>,
  optimistic: (board: BoardDto, vars: TVars) => BoardDto,
  rollback: (board: BoardDto, before: BoardDto, vars: TVars) => BoardDto,
) {
  const qc = useQueryClient();
  const key = keys.board(sprintId);
  return useMutation({
    mutationKey: boardMutationKey(sprintId),
    meta: { toastErrors: true },
    mutationFn,
    onMutate: async (vars: TVars) => {
      await qc.cancelQueries({ queryKey: key });
      const before = qc.getQueryData<BoardDto>(key);
      if (before) qc.setQueryData(key, optimistic(before, vars));
      return { before };
    },
    onError: (_error, vars, context) => {
      const before = context?.before;
      if (before) {
        qc.setQueryData<BoardDto>(key, (board) => (board ? rollback(board, before, vars) : board));
      }
    },
    onSettled: () => settleBoard(qc, sprintId),
  });
}

/** Appends unless an item with the same id is already there (e.g. via polling). */
function appendUnique<T extends { id: string }>(items: readonly T[], item: T): T[] {
  return items.some((i) => i.id === item.id) ? [...items] : [...items, item];
}

export function useCreateEntry(sprintId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: boardMutationKey(sprintId),
    mutationFn: (input: CreateEntryInput) =>
      api<EntryDto>("POST", `/sprints/${sprintId}/entries`, input),
    onSuccess: (entry) => {
      qc.setQueryData<BoardDto>(keys.board(sprintId), (board) =>
        board ? { ...board, entries: appendUnique(board.entries, entry) } : board,
      );
    },
    onSettled: () => settleBoard(qc, sprintId),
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
    mutationKey: boardMutationKey(sprintId),
    meta: { toastErrors: true },
    mutationFn: (input: CreateLinkInput) =>
      api<LinkDto>("POST", `/sprints/${sprintId}/links`, input),
    onSuccess: (link) => {
      qc.setQueryData<BoardDto>(keys.board(sprintId), (board) =>
        board ? { ...board, links: appendUnique(board.links, link) } : board,
      );
    },
    onSettled: () => settleBoard(qc, sprintId),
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
