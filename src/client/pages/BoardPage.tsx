import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router";
import { localToday, nearestSprintDay, sprintDays } from "../../shared/dates";
import { DiaryBoard } from "../components/board/DiaryBoard";
import { EntryDialog, type EntryDialogState } from "../components/board/EntryDialog";
import { SentimentLegend } from "../components/Sentiment";
import { SprintHeader } from "../components/SprintHeader";
import { Button } from "../components/ui/Button";
import { ErrorNotice, PageError, PageLoading } from "../components/ui/Feedback";
import { useRequiredParams } from "../hooks/useRequiredParams";
import { errorMessage } from "../lib/api";
import { useBoard, useCreateLink, useMe, useUpdateEntry } from "../lib/queries";
import { LAST_TEAM_KEY, writeLocal } from "../lib/storage";
import { paths } from "../router";

export function BoardPage() {
  const { teamId, sprintId } = useRequiredParams("teamId", "sprintId");
  const { data: me } = useMe();
  const board = useBoard(sprintId);
  const updateEntry = useUpdateEntry(sprintId);
  const createLink = useCreateLink(sprintId);
  const [dialog, setDialog] = useState<EntryDialogState>(null);
  const [linkFrom, setLinkFrom] = useState<string | null>(null);
  const today = localToday();

  useEffect(() => writeLocal(LAST_TEAM_KEY, teamId), [teamId]);

  // Escape leaves link mode.
  useEffect(() => {
    if (!linkFrom) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setLinkFrom(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [linkFrom]);

  const days = useMemo(
    () => (board.data ? sprintDays(board.data.sprint.startDate, board.data.sprint.weeks) : []),
    [board.data],
  );

  if (board.isPending || !me) return <PageLoading />;
  if (board.isError) {
    return (
      <PageError
        error={board.error}
        action={
          <Link to={paths.team(teamId)} className="text-sm underline">
            Back to team
          </Link>
        }
      />
    );
  }

  const data = board.data;
  const logDay = nearestSprintDay(days, today) ?? data.sprint.startDate;
  const ended = today > data.sprint.endDate;
  const notStarted = today < data.sprint.startDate;
  const linkSource = linkFrom ? data.entries.find((e) => e.id === linkFrom) : undefined;
  const mutationError = updateEntry.error ?? createLink.error;

  return (
    <div className="mx-auto flex max-w-[1600px] flex-col gap-4 px-4 py-6">
      <SprintHeader
        board={data}
        view="diary"
        actions={
          <Button
            size="sm"
            variant="primary"
            onClick={() => setDialog({ kind: "create", date: logDay })}
          >
            + Log entry
          </Button>
        }
      />

      {ended ? (
        <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-2">
          This sprint has ended.{" "}
          <Link to={paths.retro(teamId, sprintId)} className="font-medium text-ink underline">
            Open the retro view
          </Link>{" "}
          to look back on it together.
        </p>
      ) : notStarted ? (
        <p className="rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-2">
          This sprint hasn't started yet.
        </p>
      ) : null}

      {linkSource ? (
        <div
          role="status"
          className="sticky top-16 z-40 flex items-center gap-3 rounded-lg bg-primary px-3 py-2 text-sm text-primary-ink shadow-lg"
        >
          <span className="min-w-0 flex-1 truncate">
            Drawing an arrow from <strong>“{linkSource.text}”</strong>. Click the entry it leads to.
          </span>
          <button
            type="button"
            onClick={() => setLinkFrom(null)}
            className="rounded px-2 py-0.5 underline"
          >
            Cancel (Esc)
          </button>
        </div>
      ) : null}

      {mutationError ? (
        <div className="flex items-start gap-2">
          <ErrorNotice error={new Error(errorMessage(mutationError))} className="flex-1" />
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              updateEntry.reset();
              createLink.reset();
            }}
          >
            Dismiss
          </Button>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <SentimentLegend />
        <p className="text-xs text-ink-3">
          Click an empty day in your row to add · drag a box to move it, its edges to stretch it ·
          hover to see its arrows
        </p>
      </div>

      <DiaryBoard
        board={data}
        viewerId={me.user.id}
        mode="edit"
        today={today}
        linkFrom={linkFrom}
        onCreateAt={(date) => setDialog({ kind: "create", date })}
        onOpenEntry={(entry) => setDialog({ kind: "open", entryId: entry.id })}
        onMoveEntry={(entry, startDate, endDate) =>
          updateEntry.mutate({ entryId: entry.id, startDate, endDate })
        }
        onStartLink={setLinkFrom}
        onCompleteLink={(toEntryId) => {
          if (linkFrom && toEntryId !== linkFrom)
            createLink.mutate({ fromEntryId: linkFrom, toEntryId });
          setLinkFrom(null);
        }}
      />

      {data.people.length <= 1 ? (
        <p className="text-center text-sm text-ink-3">
          Only you so far.{" "}
          <Link to={paths.teamSettings(teamId)} className="underline">
            Invite your team
          </Link>
          .
        </p>
      ) : null}

      <EntryDialog
        board={data}
        viewerId={me.user.id}
        state={dialog}
        onClose={() => setDialog(null)}
        onStartLink={setLinkFrom}
      />
    </div>
  );
}
