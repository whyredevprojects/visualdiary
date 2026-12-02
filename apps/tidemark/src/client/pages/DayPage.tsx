import { Link, useNavigate, useParams } from "react-router";
import type { DayDto, EntryDto } from "../../shared/api";
import type { EntryType, Routine } from "../../shared/domain";
import { CoachSlot } from "../components/coach";
import { EntryCard } from "../components/entries";
import { JottingsSection } from "../components/jottings";
import { LoadError, PageHeader, SkeletonCards } from "../components/ui";
import { addDays, formatLongDate, isIsoDate } from "../lib/dates";
import { useDay, useMeData, useToday } from "../lib/queries";
import { routineOf } from "../lib/today";
import { paths } from "../paths";
import { NotFoundPage } from "./NotFoundPage";

export function DayPage() {
  const { date } = useParams();
  const day = useDay(isIsoDate(date) ? date : null);
  const today = useToday();
  if (!isIsoDate(date)) return <NotFoundPage />;
  const isLatest = today.data ? date >= today.data.date : false;

  const title = formatLongDate(date, String(new Date().getFullYear()));
  const nav = (
    <div className="wa-split">
      <Link to={paths.journal()} className="wa-caption-m">
        <wa-icon name="arrow-left"></wa-icon> Journal
      </Link>
      <div className="wa-cluster wa-gap-2xs">
        <Link to={paths.day(addDays(date, -1))} className="tm-icon-link" aria-label="Previous day">
          <wa-icon name="chevron-left"></wa-icon>
        </Link>
        {isLatest ? null : (
          <Link to={paths.day(addDays(date, 1))} className="tm-icon-link" aria-label="Next day">
            <wa-icon name="chevron-right"></wa-icon>
          </Link>
        )}
      </div>
    </div>
  );

  if (day.isPending) {
    return (
      <div className="wa-stack wa-gap-xl">
        {nav}
        <PageHeader title={title} />
        <SkeletonCards count={2} />
      </div>
    );
  }
  if (day.isError) {
    return (
      <div className="wa-stack wa-gap-xl">
        {nav}
        <PageHeader title={title} />
        <LoadError
          message="Couldn't load this day. Try again."
          onRetry={() => void day.refetch()}
        />
      </div>
    );
  }
  return (
    <div className="wa-stack wa-gap-xl">
      {nav}
      <PageHeader title={title} />
      <DayBody day={day.data} />
    </div>
  );
}

function DayBody({ day }: { day: DayDto }) {
  const navigate = useNavigate();
  const { coach, settings } = useMeData();
  const routine = routineOf(settings);
  const entries = [day.morning, day.evening].filter((e): e is EntryDto => e !== null);

  // Jottings sit between the morning and the evening; a day with only
  // jottings still shows them (it just isn't a reflected day).
  const jottings = <JottingsSection date={day.date} jottings={day.jottings} />;

  if (entries.length === 0) {
    return day.editable ? (
      <div className="wa-stack wa-gap-l">
        {jottings}
        <div className="wa-stack wa-gap-m wa-align-items-start">
          <p className="tm-quiet">Nothing written yet.</p>
          <EmptyDayActions date={day.date} routine={routine} />
        </div>
      </div>
    ) : (
      <div className="wa-stack wa-gap-l">
        {jottings}
        <p className="tm-empty-line tm-quiet">Nothing written this day.</p>
      </div>
    );
  }

  const edit = (type: EntryType) =>
    day.editable ? (
      <wa-button
        size="s"
        variant="brand"
        appearance="plain"
        onClick={() => navigate(paths.write(type, day.date))}
      >
        <wa-icon slot="start" name="pen"></wa-icon>
        Edit
      </wa-button>
    ) : null;

  return (
    <div className="wa-stack wa-gap-l">
      {day.intention && !day.morning ? (
        <section className="tm-intention">
          <p className="wa-caption-m tm-quiet">Intention for the day</p>
          <p className="tm-intention-text">{day.intention.text}</p>
        </section>
      ) : null}
      {day.morning ? (
        <div className="wa-stack wa-gap-m">
          <EntryCard entry={day.morning} actions={edit("morning")} />
          {coach.configured && coach.enabled ? (
            <CoachSlot
              target={{ kind: "entry", date: day.date, type: "morning" }}
              auto={false}
              excluded={day.morning.private}
              askLabel="Ask the coach for a thought"
            />
          ) : null}
        </div>
      ) : day.editable ? (
        <WriteMissing type="morning" date={day.date} inRoutine={routine.morning} />
      ) : null}
      {jottings}
      {day.evening ? (
        <div className="wa-stack wa-gap-m">
          <EntryCard entry={day.evening} actions={edit("evening")} />
          {coach.configured && coach.enabled ? (
            <CoachSlot
              target={{ kind: "entry", date: day.date, type: "evening" }}
              auto={false}
              excluded={day.evening.private}
              askLabel="Ask the coach for a thought"
            />
          ) : null}
        </div>
      ) : day.editable ? (
        <WriteMissing type="evening" date={day.date} inRoutine={routine.evening} />
      ) : null}
      {!day.editable ? (
        <p className="wa-caption-m tm-quiet">Entries older than a week are kept as written.</p>
      ) : null}
    </div>
  );
}

/**
 * The buttons on an empty, editable day. The brand button writes a routine
 * entry (the evening if it is one, else the morning); with neither in the
 * routine both are plain.
 */
function EmptyDayActions({ date, routine }: { date: string; routine: Routine }) {
  const navigate = useNavigate();
  const lead: EntryType | null = routine.evening ? "evening" : routine.morning ? "morning" : null;
  if (lead === null) {
    return (
      <div className="wa-cluster wa-gap-s">
        {(["morning", "evening"] as const).map((type) => (
          <wa-button
            key={type}
            appearance="plain"
            variant="neutral"
            onClick={() => navigate(paths.write(type, date))}
          >
            Write the {type}
          </wa-button>
        ))}
      </div>
    );
  }
  const other: EntryType = lead === "evening" ? "morning" : "evening";
  return (
    <div className="wa-cluster wa-gap-s">
      <wa-button variant="brand" onClick={() => navigate(paths.write(lead, date))}>
        Write this day
      </wa-button>
      <wa-button
        appearance="plain"
        variant="neutral"
        onClick={() => navigate(paths.write(other, date))}
      >
        Write the {other} instead
      </wa-button>
    </div>
  );
}

/** Where a missing entry would be: a button for a routine one, a quiet link otherwise. */
function WriteMissing({
  type,
  date,
  inRoutine,
}: {
  type: EntryType;
  date: string;
  inRoutine: boolean;
}) {
  const navigate = useNavigate();
  if (!inRoutine) {
    return (
      <p className="wa-body-s">
        <Link to={paths.write(type, date)}>Write the {type}</Link>
      </p>
    );
  }
  return (
    <div>
      <wa-button
        appearance="outlined"
        variant="neutral"
        onClick={() => navigate(paths.write(type, date))}
      >
        <wa-icon
          slot="start"
          name={type === "morning" ? "sun" : "moon"}
          variant="regular"
        ></wa-icon>
        Write the {type}
      </wa-button>
    </div>
  );
}
