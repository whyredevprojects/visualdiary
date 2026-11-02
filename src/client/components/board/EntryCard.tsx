import { type PointerEvent as ReactPointerEvent, useEffect, useRef } from "react";
import type { EntryDto } from "../../../shared/api-types";
import { formatSpan } from "../../lib/format";
import { SENTIMENT_META } from "../../lib/sentiment";
import { SentimentGlyph } from "../Sentiment";

export type DragMode = "move" | "start" | "end";

export interface DragHandlers {
  /** Maps a viewport x coordinate to a day column index. */
  dayAt: (clientX: number) => number;
  dayCount: number;
  onPreview: (entryId: string, start: number, end: number) => void;
  onCommit: (entryId: string, start: number, end: number) => void;
  onCancel: () => void;
}

interface EntryCardProps {
  entry: EntryDto;
  /** Inclusive day indices currently displayed (may be a drag preview). */
  start: number;
  end: number;
  editable: boolean;
  dimmed: boolean;
  /** Link mode: the card is a valid arrow target / the arrow's source. */
  linkState: "none" | "source" | "target";
  drag?: DragHandlers | undefined;
  onOpen: () => void;
  onStartLink?: (() => void) | undefined;
  onHover: (hovering: boolean) => void;
}

const DRAG_THRESHOLD_PX = 4;

export function EntryCard({
  entry,
  start,
  end,
  editable,
  dimmed,
  linkState,
  drag,
  onOpen,
  onStartLink,
  onHover,
}: EntryCardProps) {
  const meta = SENTIMENT_META[entry.sentiment];
  const suppressClick = useRef(false);
  const mainButton = useRef<HTMLButtonElement>(null);

  // Starting link mode unmounts the arrow button that had focus; keep
  // keyboard users on this card instead of dropping them to <body>.
  useEffect(() => {
    if (linkState === "source" && document.activeElement === document.body) {
      mainButton.current?.focus();
    }
  }, [linkState]);

  function beginDrag(e: ReactPointerEvent, mode: DragMode) {
    if (!drag || !editable || linkState !== "none" || e.button !== 0) return;
    // On touch screens a swipe across a card should scroll the board, so
    // only the explicit edge handles start a drag there.
    if (mode === "move" && e.pointerType === "touch") return;
    // Let the card's own buttons (e.g. "draw an arrow") receive their click.
    if (mode === "move" && (e.target as HTMLElement).closest("[data-no-drag]")) return;
    e.stopPropagation();
    const dragHandlers = drag;
    const originX = e.clientX;
    const originDay = dragHandlers.dayAt(originX);
    const initial = { start, end };
    let moved = false;
    let current = initial;

    // Window listeners rather than pointer capture: capture would retarget
    // the click that follows a plain press, breaking the inner buttons.
    const onMove = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - originX) < DRAG_THRESHOLD_PX) return;
      moved = true;
      const delta = dragHandlers.dayAt(ev.clientX) - originDay;
      current = applyDrag(mode, initial, delta, dragHandlers.dayCount);
      dragHandlers.onPreview(entry.id, current.start, current.end);
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      if (!moved) return;
      suppressClick.current = true;
      // A drag ending outside the card produces no click to swallow.
      window.setTimeout(() => {
        suppressClick.current = false;
      }, 0);
      if (commit && (current.start !== initial.start || current.end !== initial.end)) {
        dragHandlers.onCommit(entry.id, current.start, current.end);
      } else {
        dragHandlers.onCancel();
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
  }

  const ring =
    linkState === "source"
      ? "ring-2 ring-ink ring-offset-2 ring-offset-surface"
      : linkState === "target"
        ? "hover:ring-2 hover:ring-ink cursor-crosshair"
        : "";

  return (
    <article
      data-entry-id={entry.id}
      onPointerDown={(e) => beginDrag(e, "move")}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
      className={`group relative z-10 m-1 flex min-h-11 items-start rounded-lg border-l-4 shadow-sm transition-opacity ${meta.border} ${meta.tint} ${ring} ${dimmed ? "opacity-35" : ""} ${editable && linkState === "none" ? "cursor-grab active:cursor-grabbing" : ""}`}
    >
      <button
        ref={mainButton}
        type="button"
        onClick={() => {
          if (suppressClick.current) return;
          onOpen();
        }}
        onFocus={() => onHover(true)}
        onBlur={() => onHover(false)}
        aria-label={`${meta.label}: ${entry.text} (${formatSpan(entry.startDate, entry.endDate)})`}
        title={entry.text}
        className="flex min-w-0 flex-1 items-start gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] leading-snug text-ink"
      >
        <SentimentGlyph sentiment={entry.sentiment} size="sm" />
        <span className="line-clamp-4 min-w-0 break-words">{entry.text}</span>
      </button>

      {editable && onStartLink && linkState === "none" ? (
        <button
          type="button"
          data-no-drag
          onClick={onStartLink}
          aria-label="Draw an arrow from this entry"
          title="Draw an arrow to another entry"
          className="absolute top-1 right-1 rounded-md bg-surface-1/90 p-1 text-ink-3 opacity-0 shadow-sm transition group-hover:opacity-100 hover:text-ink focus-visible:opacity-100"
        >
          <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden="true">
            <path
              d="M2 8h10M9 4.5L12.5 8 9 11.5"
              stroke="currentColor"
              strokeWidth="1.6"
              fill="none"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      ) : null}

      {editable && drag && linkState === "none" ? (
        <>
          <ResizeHandle side="start" onPointerDown={(e) => beginDrag(e, "start")} />
          <ResizeHandle side="end" onPointerDown={(e) => beginDrag(e, "end")} />
        </>
      ) : null}
    </article>
  );
}

/** Pointer-only affordance; keyboard users change days in the entry dialog. */
function ResizeHandle({
  side,
  onPointerDown,
}: {
  side: "start" | "end";
  onPointerDown: (e: ReactPointerEvent) => void;
}) {
  return (
    <span
      aria-hidden="true"
      onPointerDown={onPointerDown}
      className={`absolute inset-y-0 w-2.5 cursor-ew-resize touch-none ${side === "start" ? "-left-1" : "-right-1"} after:absolute after:inset-y-2 after:left-1/2 after:w-0.5 after:-translate-x-1/2 after:rounded-full after:bg-ink-3 after:opacity-0 group-hover:after:opacity-60`}
    />
  );
}

export function applyDrag(
  mode: DragMode,
  initial: { start: number; end: number },
  delta: number,
  dayCount: number,
): { start: number; end: number } {
  const last = dayCount - 1;
  if (mode === "move") {
    const length = initial.end - initial.start;
    const start = Math.min(Math.max(initial.start + delta, 0), last - length);
    return { start, end: start + length };
  }
  if (mode === "start") {
    return { start: Math.min(Math.max(initial.start + delta, 0), initial.end), end: initial.end };
  }
  return {
    start: initial.start,
    end: Math.max(Math.min(initial.end + delta, last), initial.start),
  };
}
