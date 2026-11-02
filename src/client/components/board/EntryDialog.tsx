import { type FormEvent, useMemo, useState } from "react";
import type { BoardDto, EntryDto } from "../../../shared/api-types";
import { type IsoDate, sprintDays } from "../../../shared/dates";
import { LIMITS, type Sentiment } from "../../../shared/domain";
import { createEntrySchema } from "../../../shared/schemas";
import { formatDayLong, formatSpan } from "../../lib/format";
import { useCreateEntry, useDeleteEntry, useDeleteLink, useUpdateEntry } from "../../lib/queries";
import { SENTIMENT_META } from "../../lib/sentiment";
import { settle } from "../../lib/settle";
import { SentimentGlyph, SentimentPicker } from "../Sentiment";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { ErrorNotice } from "../ui/Feedback";
import { controlClass, SelectField } from "../ui/Field";

export type EntryDialogState =
  | { kind: "create"; date: IsoDate }
  | { kind: "open"; entryId: string }
  | null;

interface EntryDialogProps {
  board: BoardDto;
  viewerId: string;
  state: EntryDialogState;
  onClose: () => void;
  onStartLink: (entryId: string) => void;
}

export function EntryDialog({ board, viewerId, state, onClose, onStartLink }: EntryDialogProps) {
  const entry =
    state?.kind === "open" ? board.entries.find((e) => e.id === state.entryId) : undefined;
  const isOwn = entry?.authorId === viewerId;
  const author = entry ? board.people.find((p) => p.id === entry.authorId) : undefined;

  const title = !state
    ? ""
    : state.kind === "create"
      ? "New entry"
      : isOwn
        ? "Edit entry"
        : `${author?.name ?? "Someone"}'s entry`;

  return (
    <Dialog
      open={state !== null && (state.kind === "create" || entry !== undefined)}
      onClose={onClose}
      title={title}
    >
      {state?.kind === "create" ? (
        <EntryForm
          key={`new-${state.date}`}
          board={board}
          initialDate={state.date}
          onDone={onClose}
        />
      ) : entry && isOwn ? (
        <EntryForm key={entry.id} board={board} entry={entry} onDone={onClose}>
          <LinksSection board={board} entry={entry} viewerId={viewerId} />
          <Button
            size="sm"
            variant="ghost"
            className="self-start"
            onClick={() => {
              onClose();
              onStartLink(entry.id);
            }}
          >
            → Draw an arrow to another entry
          </Button>
        </EntryForm>
      ) : entry ? (
        <EntryDetails board={board} entry={entry} viewerId={viewerId} />
      ) : null}
    </Dialog>
  );
}

interface EntryFormProps {
  board: BoardDto;
  entry?: EntryDto;
  initialDate?: IsoDate;
  onDone: () => void;
  children?: React.ReactNode;
}

function EntryForm({ board, entry, initialDate, onDone, children }: EntryFormProps) {
  const days = useMemo(
    () => sprintDays(board.sprint.startDate, board.sprint.weeks),
    [board.sprint],
  );
  const create = useCreateEntry(board.sprint.id);
  const update = useUpdateEntry(board.sprint.id);
  const remove = useDeleteEntry(board.sprint.id);

  const firstDay = initialDate ?? days[0] ?? board.sprint.startDate;
  const [text, setText] = useState(entry?.text ?? "");
  const [sentiment, setSentiment] = useState<Sentiment>(entry?.sentiment ?? "neutral");
  const [startDate, setStartDate] = useState<IsoDate>(entry?.startDate ?? firstDay);
  const [endDate, setEndDate] = useState<IsoDate>(entry?.endDate ?? firstDay);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = entry ? update : create;

  async function submit() {
    const parsed = createEntrySchema.safeParse({ text, sentiment, startDate, endDate });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0])] ??= issue.message;
      return setErrors(next);
    }
    setErrors({});
    const result = entry
      ? await settle(update.mutateAsync({ entryId: entry.id, ...parsed.data }))
      : await settle(create.mutateAsync(parsed.data));
    if (result.ok) onDone();
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void submit();
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="entry-text" className="text-sm font-medium">
          What happened?
        </label>
        <textarea
          id="entry-text"
          // biome-ignore lint/a11y/noAutofocus: the dialog exists to capture this text.
          autoFocus
          rows={3}
          maxLength={LIMITS.entryTextMax}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void submit();
            }
          }}
          placeholder="e.g. Pairing session finally cracked the flaky test"
          aria-invalid={errors.text ? true : undefined}
          className={`${controlClass} resize-y`}
        />
        <div className="flex justify-between text-xs text-ink-3">
          <span className="text-danger">{errors.text}</span>
          <span>
            {text.length}/{LIMITS.entryTextMax} · ⌘/Ctrl+Enter to save
          </span>
        </div>
      </div>

      <SentimentPicker value={sentiment} onChange={setSentiment} />

      <div className="grid grid-cols-2 gap-3">
        <SelectField
          label="From"
          value={startDate}
          onChange={(e) => {
            const value = e.target.value;
            setStartDate(value);
            if (value > endDate) setEndDate(value);
          }}
        >
          {days.map((d) => (
            <option key={d} value={d}>
              {formatDayLong(d)}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Until"
          value={endDate}
          onChange={(e) => setEndDate(e.target.value)}
          error={errors.endDate}
        >
          {days
            .filter((d) => d >= startDate)
            .map((d) => (
              <option key={d} value={d}>
                {formatDayLong(d)}
              </option>
            ))}
        </SelectField>
      </div>

      {children}

      <ErrorNotice error={mutation.error ?? remove.error} />

      <div className="flex items-center gap-2 border-t border-line pt-4">
        {entry ? (
          <Button
            variant="danger"
            size="sm"
            busy={remove.isPending}
            onClick={async () => {
              if (!window.confirm("Delete this entry and its arrows?")) return;
              if ((await settle(remove.mutateAsync(entry.id))).ok) onDone();
            }}
          >
            Delete
          </Button>
        ) : null}
        <div className="ml-auto flex gap-2">
          <Button onClick={onDone}>Cancel</Button>
          <Button type="submit" variant="primary" busy={mutation.isPending}>
            {entry ? "Save" : "Add entry"}
          </Button>
        </div>
      </div>
    </form>
  );
}

function EntryDetails({
  board,
  entry,
  viewerId,
}: {
  board: BoardDto;
  entry: EntryDto;
  viewerId: string;
}) {
  const meta = SENTIMENT_META[entry.sentiment];
  return (
    <div className="flex flex-col gap-4">
      <div className={`rounded-lg border-l-4 px-3 py-2 ${meta.border} ${meta.tint}`}>
        <p className="whitespace-pre-wrap text-sm">{entry.text}</p>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-ink-3">Mood</dt>
        <dd className="flex items-center gap-1.5">
          <SentimentGlyph sentiment={entry.sentiment} size="sm" /> {meta.label}
        </dd>
        <dt className="text-ink-3">When</dt>
        <dd>{formatSpan(entry.startDate, entry.endDate)}</dd>
      </dl>
      <LinksSection board={board} entry={entry} viewerId={viewerId} />
    </div>
  );
}

/** Arrows touching an entry, with removal where the viewer owns either end. */
function LinksSection({
  board,
  entry,
  viewerId,
}: {
  board: BoardDto;
  entry: EntryDto;
  viewerId: string;
}) {
  const removeLink = useDeleteLink(board.sprint.id);
  const byId = useMemo(() => new Map(board.entries.map((e) => [e.id, e])), [board.entries]);
  const names = useMemo(() => new Map(board.people.map((p) => [p.id, p.name])), [board.people]);

  const related = board.links
    .filter((l) => l.fromEntryId === entry.id || l.toEntryId === entry.id)
    .map((link) => {
      const outgoing = link.fromEntryId === entry.id;
      const other = byId.get(outgoing ? link.toEntryId : link.fromEntryId);
      return other ? { link, outgoing, other } : null;
    })
    .filter((x) => x !== null);

  if (related.length === 0) return null;
  return (
    <section>
      <h3 className="mb-2 text-sm font-medium">Arrows</h3>
      <ul className="flex flex-col gap-1.5">
        {related.map(({ link, outgoing, other }) => {
          const canRemove = entry.authorId === viewerId || other.authorId === viewerId;
          return (
            <li
              key={link.id}
              className="flex items-center gap-2 rounded-lg bg-surface-2 px-2.5 py-1.5 text-sm"
            >
              <span className="text-ink-3" title={outgoing ? "Leads to" : "Comes from"}>
                {outgoing ? "→" : "←"}
              </span>
              <SentimentGlyph sentiment={other.sentiment} size="sm" />
              <span className="min-w-0 flex-1 truncate" title={other.text}>
                <span className="text-ink-3">{names.get(other.authorId) ?? "Someone"}:</span>{" "}
                {other.text}
              </span>
              {canRemove ? (
                <button
                  type="button"
                  onClick={() => removeLink.mutate(link.id)}
                  className="rounded px-1.5 text-xs text-ink-3 hover:bg-surface-3 hover:text-danger"
                  aria-label={`Remove arrow ${outgoing ? "to" : "from"} "${other.text}"`}
                >
                  Remove
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
