import { type ReactNode, useMemo, useRef } from "react";
import { Link } from "react-router";
import { sprintDays } from "../../shared/dates";
import { computeInsights } from "../../shared/insights";
import { Highlights } from "../components/retro/Highlights";
import { MoodMap } from "../components/retro/MoodMap";
import { PulseChart } from "../components/retro/PulseChart";
import { Replay } from "../components/retro/Replay";
import { SummaryTiles } from "../components/retro/SummaryTiles";
import { RoughPatches, Threads } from "../components/retro/Threads";
import { SprintHeader } from "../components/SprintHeader";
import { Button } from "../components/ui/Button";
import { EmptyState, PageError, PageLoading } from "../components/ui/Feedback";
import { useRequiredParams } from "../hooks/useRequiredParams";
import { useBoard, useMe } from "../lib/queries";
import { paths } from "../router";

export function RetroPage() {
  const { teamId, sprintId } = useRequiredParams("teamId", "sprintId");
  const { data: me } = useMe();
  const board = useBoard(sprintId);
  const pageRef = useRef<HTMLDivElement>(null);

  const days = useMemo(
    () => (board.data ? sprintDays(board.data.sprint.startDate, board.data.sprint.weeks) : []),
    [board.data],
  );
  const insights = useMemo(
    () =>
      board.data
        ? computeInsights({
            days,
            people: board.data.people,
            entries: board.data.entries,
            links: board.data.links,
          })
        : null,
    [board.data, days],
  );

  if (board.isPending || !me) return <PageLoading />;
  if (!board.data || !insights) return <PageError error={board.error} />;

  const data = board.data;
  // Current members who logged something (former members aren't "of N").
  const memberIds = new Set(data.people.filter((p) => p.isMember).map((p) => p.id));
  const contributors = new Set(
    data.entries.map((e) => e.authorId).filter((id) => memberIds.has(id)),
  ).size;
  const members = memberIds.size;
  const activePeople = insights.people.filter(
    (p) => p.person.isMember || p.counts.good + p.counts.neutral + p.counts.bad > 0,
  );

  return (
    <div ref={pageRef} className="overflow-y-auto bg-surface">
      <div className="mx-auto flex max-w-[1600px] flex-col gap-8 px-4 py-6">
        <SprintHeader
          board={data}
          view="retro"
          actions={
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                if (document.fullscreenElement) void document.exitFullscreen();
                else void pageRef.current?.requestFullscreen();
              }}
            >
              ⛶ Present
            </Button>
          }
        />

        {data.entries.length === 0 ? (
          <EmptyState title="Nothing logged in this sprint yet">
            <p className="text-sm text-ink-2">
              Once people add entries on the{" "}
              <Link to={paths.board(teamId, sprintId)} className="underline">
                diary
              </Link>
              , this page turns them into a retro.
            </p>
          </EmptyState>
        ) : (
          <>
            <SummaryTiles
              totals={insights.totals}
              contributors={contributors}
              members={members}
              threads={insights.threads.length}
            />

            <Section
              title="Team pulse"
              subtitle="How many good and bad things were going on each day."
            >
              <PulseChart days={insights.team} />
            </Section>

            <Section title="Mood map" subtitle="Each person's day, from mostly bad to mostly good.">
              <MoodMap people={activePeople} days={days} />
            </Section>

            <Section title="The whole sprint" subtitle="Replay it day by day, or filter by mood.">
              <Replay board={data} days={days} viewerId={me.user.id} />
            </Section>

            <div className="grid gap-8 lg:grid-cols-[2fr_1fr]">
              <Section
                title="Threads"
                subtitle="Linked entries: what led to what. Good places to start the discussion."
              >
                <Threads threads={insights.threads} people={data.people} />
              </Section>
              <Section
                title="Rough patches"
                subtitle="Two or more bad days in a row. Worth a check-in."
              >
                <RoughPatches patches={insights.roughPatches} />
              </Section>
            </div>

            <Section title="Retro board" subtitle="Everything that was logged, grouped by mood.">
              <Highlights entries={data.entries} people={data.people} />
            </Section>
          </>
        )}
      </div>
    </div>
  );
}

function Section({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <header>
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {subtitle ? <p className="text-sm text-ink-2">{subtitle}</p> : null}
      </header>
      {children}
    </section>
  );
}
