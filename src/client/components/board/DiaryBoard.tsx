import {
  type CSSProperties,
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { BoardDto, EntryDto, PersonDto } from "../../../shared/api-types";
import { type IsoDate, sprintDays } from "../../../shared/dates";
import { type Sentiment, WORKDAYS_PER_WEEK } from "../../../shared/domain";
import { packLane } from "../../../shared/layout";
import { formatDayLong, formatWeekday } from "../../lib/format";
import { Avatar } from "../ui/Avatar";
import { ArrowLayer } from "./ArrowLayer";
import { type DragHandlers, EntryCard } from "./EntryCard";
import type { Point } from "./geometry";

export interface DiaryBoardProps {
  board: BoardDto;
  viewerId: string;
  /** "edit": the viewer can add/move/link their own entries. */
  mode: "edit" | "view";
  today?: IsoDate | undefined;
  /** Replay: only entries started by this day are shown, clipped to it. */
  visibleUntil?: IsoDate | undefined;
  sentiments?: ReadonlySet<Sentiment> | undefined;
  /** Link mode source; clicking another card completes the arrow. */
  linkFrom?: string | null | undefined;
  onCreateAt?: ((date: IsoDate) => void) | undefined;
  onOpenEntry?: ((entry: EntryDto) => void) | undefined;
  /** Resolves once the move has been saved or rolled back. */
  onMoveEntry?:
    | ((entry: EntryDto, startDate: IsoDate, endDate: IsoDate) => Promise<void>)
    | undefined;
  onStartLink?: ((entryId: string) => void) | undefined;
  onCompleteLink?: ((toEntryId: string) => void) | undefined;
}

interface PlacedEntry {
  entry: EntryDto;
  start: number;
  end: number;
}

/*
 * Column sizing: day columns share the available width equally but never
 * shrink below DAY_MIN; past that the board scrolls sideways. The width is
 * set explicitly because a max-content grid would size each `1fr` column to
 * its longest unwrapped entry text.
 */
const NAME_COLUMN = "var(--name-col)";
const DAY_MIN = "7.5rem";

export function DiaryBoard({
  board,
  viewerId,
  mode,
  today,
  visibleUntil,
  sentiments,
  linkFrom = null,
  onCreateAt,
  onOpenEntry,
  onMoveEntry,
  onStartLink,
  onCompleteLink,
}: DiaryBoardProps) {
  const canvasRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{ id: string; start: number; end: number } | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [pointer, setPointer] = useState<Point | null>(null);

  // A new link session starts without a rubber band until the pointer moves.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reset on every linkFrom change.
  useEffect(() => setPointer(null), [linkFrom]);

  const days = useMemo(
    () => sprintDays(board.sprint.startDate, board.sprint.weeks),
    [board.sprint],
  );
  const dayIndex = useMemo(() => new Map(days.map((d, i) => [d, i])), [days]);
  const lastVisible = visibleUntil
    ? (dayIndex.get(visibleUntil) ?? days.length - 1)
    : days.length - 1;

  /* Which entries to show, where. */
  const placed = useMemo(() => {
    const result: PlacedEntry[] = [];
    for (const entry of board.entries) {
      if (sentiments && !sentiments.has(entry.sentiment)) continue;
      let start = dayIndex.get(entry.startDate);
      let end = dayIndex.get(entry.endDate);
      if (start === undefined || end === undefined || start > lastVisible) continue;
      if (preview?.id === entry.id) ({ start, end } = preview);
      result.push({ entry, start, end: Math.min(end, lastVisible) });
    }
    return result;
  }, [board.entries, sentiments, dayIndex, lastVisible, preview]);

  const visibleIds = useMemo(() => new Set(placed.map((p) => p.entry.id)), [placed]);
  const links = useMemo(
    () => board.links.filter((l) => visibleIds.has(l.fromEntryId) && visibleIds.has(l.toEntryId)),
    [board.links, visibleIds],
  );

  /* Hover highlighting: the hovered entry, its arrows and their other ends. */
  const { relatedEntries, relatedLinks } = useMemo(() => {
    const entriesSet = new Set<string>();
    const linksSet = new Set<string>();
    if (hoveredId && !linkFrom) {
      for (const l of links) {
        if (l.fromEntryId === hoveredId || l.toEntryId === hoveredId) {
          linksSet.add(l.id);
          entriesSet.add(l.fromEntryId);
          entriesSet.add(l.toEntryId);
        }
      }
    }
    return { relatedEntries: entriesSet, relatedLinks: linksSet };
  }, [hoveredId, links, linkFrom]);

  /* Lanes: the viewer first, then teammates, then people who left. */
  const lanes = useMemo(() => {
    const byAuthor = new Map<string, PlacedEntry[]>();
    for (const p of placed) {
      const list = byAuthor.get(p.entry.authorId) ?? [];
      list.push(p);
      byAuthor.set(p.entry.authorId, list);
    }
    const order = (p: PersonDto) => (p.id === viewerId ? 0 : p.isMember ? 1 : 2);
    return [...board.people]
      .filter((p) => p.isMember || byAuthor.has(p.id))
      .sort((a, b) => order(a) - order(b) || a.name.localeCompare(b.name))
      .map((person) => {
        const items = byAuthor.get(person.id) ?? [];
        const packed = packLane(
          items.map((p) => ({
            id: p.entry.id,
            start: p.start,
            end: p.end,
            createdAt: p.entry.createdAt,
          })),
        );
        return { person, items, packed };
      });
  }, [placed, board.people, viewerId]);

  const dayAt = useCallback((clientX: number) => {
    const headers = canvasRef.current?.querySelectorAll<HTMLElement>("[data-day-column]") ?? [];
    let best = 0;
    let bestDistance = Number.POSITIVE_INFINITY;
    headers.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX <= r.right) {
        best = i;
        bestDistance = 0;
      } else {
        const distance = Math.min(Math.abs(clientX - r.left), Math.abs(clientX - r.right));
        if (distance < bestDistance) {
          best = i;
          bestDistance = distance;
        }
      }
    });
    return best;
  }, []);

  const drag: DragHandlers | undefined =
    mode === "edit" && onMoveEntry
      ? {
          dayAt,
          dayCount: days.length,
          onPreview: (id, start, end) => setPreview({ id, start, end }),
          onCommit: (id, start, end) => {
            const entry = board.entries.find((e) => e.id === id);
            const startDate = days[start];
            const endDate = days[end];
            // Keep showing the dragged position until the cache reflects
            // the outcome (optimistic update, or rollback on failure);
            // clearing it now would flash the card back for a frame.
            if (entry && startDate && endDate) {
              // Only clear *this* drag's preview: another card may be mid-drag.
              void onMoveEntry(entry, startDate, endDate).finally(() =>
                setPreview((p) => (p?.id === id && p.start === start && p.end === end ? null : p)),
              );
            } else {
              setPreview(null);
            }
          },
          onCancel: () => setPreview(null),
        }
      : undefined;

  // On narrow screens, open scrolled to today rather than the first Monday.
  useEffect(() => {
    const scroller = scrollerRef.current;
    const column = scroller?.querySelector<HTMLElement>("[data-today]");
    const nameColumn = scroller?.querySelector<HTMLElement>("[data-name-column]");
    if (scroller && column && scroller.scrollWidth > scroller.clientWidth) {
      scroller.scrollLeft = column.offsetLeft - (nameColumn?.offsetWidth ?? 0);
    }
  }, []);

  const gridStyle: CSSProperties = {
    gridTemplateColumns: `${NAME_COLUMN} repeat(${days.length}, minmax(0, 1fr))`,
    width: `max(100%, calc(${NAME_COLUMN} + ${days.length} * ${DAY_MIN}))`,
  };
  const layoutKey = `${placed.map((p) => `${p.entry.id}:${p.start}-${p.end}:${p.entry.text.length}`).join("|")}#${links.length}`;

  return (
    <div ref={scrollerRef} className="overflow-x-auto rounded-2xl border border-line bg-surface-1">
      <div
        ref={canvasRef}
        className="relative grid [--name-col:6.5rem] sm:[--name-col:9rem]"
        style={gridStyle}
        onPointerMove={(e) => {
          if (!linkFrom || !canvasRef.current) return;
          const r = canvasRef.current.getBoundingClientRect();
          setPointer({ x: e.clientX - r.left, y: e.clientY - r.top });
        }}
      >
        {/* Week header */}
        <div className="sticky left-0 z-30 border-b border-line bg-surface-1" />
        {Array.from({ length: board.sprint.weeks }, (_, w) => (
          <div
            key={`week-${days[w * WORKDAYS_PER_WEEK]}`}
            className={`border-b border-line px-3 pt-3 pb-1 text-xs font-semibold tracking-wide text-ink-3 uppercase ${w > 0 ? "border-l-2 border-l-line-strong" : ""}`}
            style={{ gridColumn: `span ${WORKDAYS_PER_WEEK}` }}
          >
            Week {w + 1}
          </div>
        ))}

        {/* Day header */}
        <div data-name-column className="sticky left-0 z-30 border-b border-line bg-surface-1" />
        {days.map((day, i) => {
          const isToday = day === today;
          return (
            <div
              key={day}
              data-day-column
              data-today={isToday || undefined}
              className={`border-b border-line px-3 py-2 text-sm ${i > 0 && i % WORKDAYS_PER_WEEK === 0 ? "border-l-2 border-l-line-strong" : "border-l border-l-line"} ${isToday ? "bg-surface-2" : ""}`}
            >
              <span className={isToday ? "font-semibold text-ink" : "text-ink-2"}>
                {formatWeekday(day)} {Number(day.slice(8))}
              </span>
              {isToday ? (
                <span className="ml-1.5 rounded bg-primary px-1 py-0.5 text-[10px] font-semibold text-primary-ink uppercase">
                  Today
                </span>
              ) : null}
            </div>
          );
        })}

        {/* Lanes */}
        {lanes.map(({ person, items, packed }) => {
          const isViewer = person.id === viewerId;
          const editable = isViewer && mode === "edit";
          // The viewer's lane keeps a spare row so there's always room to add.
          const rows = Math.max(packed.trackCount + (editable ? 1 : 0), 1);
          return (
            <section
              key={person.id}
              aria-label={isViewer ? "Your entries" : `${person.name}'s entries`}
              className="col-span-full grid border-b border-line last:border-b-0"
              style={{
                gridTemplateColumns: "subgrid",
                gridTemplateRows: `repeat(${rows}, minmax(3.25rem, auto))`,
              }}
            >
              <div
                className={`sticky left-0 z-30 flex items-start gap-2 border-r border-line px-2 py-3 sm:px-3 ${isViewer ? "bg-surface-2" : "bg-surface-1"}`}
                style={{ gridColumn: 1, gridRow: `1 / span ${rows}` }}
              >
                <span className="hidden sm:inline-flex">
                  <Avatar name={person.name} size="sm" />
                </span>
                <div className="min-w-0 text-sm">
                  <div className="truncate font-medium">{isViewer ? "You" : person.name}</div>
                  {!person.isMember ? (
                    <div className="text-xs text-ink-3">left the team</div>
                  ) : null}
                </div>
              </div>

              {days.map((day, i) => (
                <Fragment key={day}>
                  <DayCell
                    day={day}
                    column={i + 2}
                    rows={rows}
                    weekStart={i > 0 && i % WORKDAYS_PER_WEEK === 0}
                    isToday={day === today}
                    hidden={i > lastVisible}
                    onCreate={
                      editable && onCreateAt && !linkFrom ? () => onCreateAt(day) : undefined
                    }
                  />
                </Fragment>
              ))}

              {items.map(({ entry, start, end }) => {
                const linkState: "none" | "source" | "target" = !linkFrom
                  ? "none"
                  : linkFrom === entry.id
                    ? "source"
                    : "target";
                return (
                  <div
                    key={entry.id}
                    className="min-w-0"
                    style={{
                      gridColumn: `${start + 2} / ${end + 3}`,
                      gridRow: (packed.trackOf.get(entry.id) ?? 0) + 1,
                    }}
                  >
                    <EntryCard
                      entry={entry}
                      start={start}
                      end={end}
                      editable={editable}
                      dimmed={relatedEntries.size > 0 && !relatedEntries.has(entry.id)}
                      linkState={linkState}
                      drag={drag}
                      onOpen={() =>
                        // In link mode any click ends it: on a target it draws
                        // the arrow, on the source itself it cancels.
                        linkState === "none" ? onOpenEntry?.(entry) : onCompleteLink?.(entry.id)
                      }
                      onStartLink={onStartLink ? () => onStartLink(entry.id) : undefined}
                      onHover={(hovering) =>
                        setHoveredId((current) =>
                          hovering ? entry.id : current === entry.id ? null : current,
                        )
                      }
                    />
                  </div>
                );
              })}
            </section>
          );
        })}

        <ArrowLayer
          links={links}
          layoutKey={layoutKey}
          highlighted={relatedLinks}
          pending={linkFrom ? { fromEntryId: linkFrom, pointer } : undefined}
        />
      </div>
    </div>
  );
}

interface DayCellProps {
  day: IsoDate;
  column: number;
  rows: number;
  weekStart: boolean;
  isToday: boolean;
  hidden: boolean;
  onCreate?: (() => void) | undefined;
}

/** Background cell for one person × day; in your own lane it adds an entry. */
function DayCell({ day, column, rows, weekStart, isToday, hidden, onCreate }: DayCellProps) {
  const className = `${weekStart ? "border-l-2 border-l-line-strong" : "border-l border-l-line"} ${isToday ? "bg-surface-2/70" : ""} ${hidden ? "bg-[repeating-linear-gradient(135deg,transparent_0_6px,var(--surface-2)_6px_8px)]" : ""}`;
  const style: CSSProperties = { gridColumn: column, gridRow: `1 / span ${rows}` };
  if (!onCreate) return <div aria-hidden="true" className={className} style={style} />;
  return (
    <button
      type="button"
      onClick={onCreate}
      aria-label={`Add an entry on ${formatDayLong(day)}`}
      className={`group/cell flex items-end justify-center pb-2 text-ink-3 transition hover:bg-surface-2 focus-visible:bg-surface-2 ${className}`}
      style={style}
    >
      <span className="rounded-md px-2 py-0.5 text-xs opacity-0 transition group-hover/cell:opacity-100 group-focus-visible/cell:opacity-100">
        + Add
      </span>
    </button>
  );
}
