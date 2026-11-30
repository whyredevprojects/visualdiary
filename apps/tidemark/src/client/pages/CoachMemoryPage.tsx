import type WaTextarea from "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import { useState } from "react";
import { Link } from "react-router";
import type { CoachMemoryItemDto, ExperimentDto } from "../../shared/api";
import { LIMITS } from "../../shared/domain";
import { EmptyState, LoadError, PageHeader, SkeletonCards } from "../components/ui";
import { CHECKIN_LABEL } from "../lib/coach-copy";
import { formatMonth, formatShortDate, formatWeekTitle } from "../lib/dates";
import {
  useCoachMemory,
  useDeleteMemory,
  useMeData,
  useUpdateExperiment,
  useUpdateMemory,
} from "../lib/queries";
import { paths } from "../paths";

function MemoryItem({ item }: { item: CoachMemoryItemDto }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(item.text);
  const update = useUpdateMemory();
  const remove = useDeleteMemory();
  const period =
    item.kind === "weekly" ? formatWeekTitle(item.periodKey) : formatMonth(item.periodKey);
  return (
    <li>
      <wa-card appearance="outlined">
        <div slot="header" className="wa-split wa-gap-s">
          <span className="wa-caption-m">{period}</span>
          <span className="wa-cluster wa-gap-xs">
            {item.stale ? (
              <wa-tag size="s" appearance="filled" variant="neutral">
                Out of date
              </wa-tag>
            ) : null}
            {item.editedByUser ? (
              <wa-tag size="s" appearance="filled" variant="neutral">
                Edited by you
              </wa-tag>
            ) : null}
          </span>
        </div>
        {editing ? (
          <form
            className="wa-stack wa-gap-s"
            onSubmit={(e) => {
              e.preventDefault();
              if (text.trim())
                update.mutate(
                  { id: item.id, text: text.trim() },
                  { onSuccess: () => setEditing(false) },
                );
            }}
          >
            <wa-textarea
              label="What the coach remembers"
              value={text}
              maxlength={LIMITS.coachMemoryMax}
              resize="auto"
              rows={4}
              className="tm-hide-label"
              onInput={(e) => setText((e.target as WaTextarea).value ?? "")}
            ></wa-textarea>
            <div className="wa-cluster wa-gap-xs">
              <wa-button
                type="submit"
                size="s"
                variant="brand"
                appearance="outlined"
                loading={update.isPending}
              >
                Save
              </wa-button>
              <wa-button
                size="s"
                appearance="plain"
                variant="neutral"
                onClick={() => {
                  setText(item.text);
                  setEditing(false);
                }}
              >
                Cancel
              </wa-button>
            </div>
          </form>
        ) : (
          <div className="wa-stack wa-gap-s">
            <p className="tm-answer-text">{item.text}</p>
            <div className="wa-cluster wa-gap-xs">
              <wa-button
                size="s"
                appearance="plain"
                variant="brand"
                onClick={() => setEditing(true)}
              >
                <wa-icon slot="start" name="pen"></wa-icon>
                Edit
              </wa-button>
              <wa-button
                size="s"
                appearance="plain"
                variant="neutral"
                loading={remove.isPending}
                onClick={() => remove.mutate(item.id)}
              >
                <wa-icon slot="start" name="trash-can" variant="regular"></wa-icon>
                Delete
              </wa-button>
            </div>
          </div>
        )}
      </wa-card>
    </li>
  );
}

const STATUS_LABEL = { active: "Active", done: "Done", dropped: "Let go" } as const;

function ExperimentItem({ experiment }: { experiment: ExperimentDto }) {
  const update = useUpdateExperiment();
  const set = (status: ExperimentDto["status"]) => update.mutate({ id: experiment.id, status });
  return (
    <li>
      <wa-card appearance="outlined">
        <div slot="header" className="wa-split wa-gap-s">
          <strong>{experiment.title}</strong>
          <wa-tag
            size="s"
            appearance="filled"
            variant={experiment.status === "active" ? "brand" : "neutral"}
          >
            {STATUS_LABEL[experiment.status]}
          </wa-tag>
        </div>
        <div className="wa-stack wa-gap-s wa-body-s">
          <p>{experiment.plan}</p>
          {experiment.why ? <p className="tm-quiet">{experiment.why}</p> : null}
          {experiment.checkins.length > 0 ? (
            <p className="tm-quiet">
              {experiment.checkins
                .map((c) => `${formatShortDate(c.date)}: ${CHECKIN_LABEL[c.outcome]}`)
                .join(" · ")}
            </p>
          ) : null}
          <div className="wa-cluster wa-gap-xs">
            {experiment.status === "active" ? (
              <>
                <wa-button
                  size="s"
                  appearance="outlined"
                  variant="neutral"
                  loading={update.isPending}
                  onClick={() => set("done")}
                >
                  Mark as done
                </wa-button>
                <wa-button
                  size="s"
                  appearance="plain"
                  variant="neutral"
                  onClick={() => set("dropped")}
                >
                  Let it go
                </wa-button>
              </>
            ) : (
              <wa-button
                size="s"
                appearance="plain"
                variant="neutral"
                loading={update.isPending}
                onClick={() => set("active")}
              >
                Start again
              </wa-button>
            )}
          </div>
          {update.isError ? (
            <p role="alert">Couldn't change that just now. You can have two active at once.</p>
          ) : null}
        </div>
      </wa-card>
    </li>
  );
}

export function CoachMemoryPage() {
  const { coach } = useMeData();
  const memory = useCoachMemory(coach.configured);
  return (
    <div className="wa-stack wa-gap-xl">
      <Link to={paths.coachSettings()} className="wa-caption-m">
        <wa-icon name="arrow-left"></wa-icon> Settings
      </Link>
      <PageHeader title="What the coach remembers">
        <p className="wa-body-s tm-quiet">
          The coach keeps a short summary of each week and month, a list of recurring themes, and
          the experiments you accepted. You can edit or delete any of it.
        </p>
      </PageHeader>
      {!coach.configured ? (
        <EmptyState icon="feather">The coach is off. Add a key in Settings to use it.</EmptyState>
      ) : memory.isPending ? (
        <SkeletonCards count={3} />
      ) : memory.isError ? (
        <LoadError message="Couldn't load this. Try again." onRetry={() => void memory.refetch()} />
      ) : (
        <>
          <section className="wa-stack wa-gap-m" aria-labelledby="exp-title">
            <h2 id="exp-title" className="wa-heading-m">
              Experiments
            </h2>
            {memory.data.experiments.length === 0 ? (
              <p className="tm-quiet">None yet. When the coach proposes one, you can accept it.</p>
            ) : (
              <ul className="wa-stack wa-gap-m wa-list-plain">
                {memory.data.experiments.map((x) => (
                  <ExperimentItem key={x.id} experiment={x} />
                ))}
              </ul>
            )}
          </section>
          <section className="wa-stack wa-gap-m" aria-labelledby="mem-title">
            <h2 id="mem-title" className="wa-heading-m">
              Summaries
            </h2>
            {memory.data.memories.length === 0 ? (
              <p className="tm-quiet">
                Nothing yet. Summaries are written when the coach reads a weekly or monthly review.
              </p>
            ) : (
              <ul className="wa-stack wa-gap-m wa-list-plain">
                {memory.data.memories.map((m) => (
                  <MemoryItem key={m.id} item={m} />
                ))}
              </ul>
            )}
          </section>
          <section className="wa-stack wa-gap-m" aria-labelledby="themes-title">
            <h2 id="themes-title" className="wa-heading-m">
              Themes
            </h2>
            {memory.data.themes.length === 0 ? (
              <p className="tm-quiet">No recurring themes yet.</p>
            ) : (
              <ul className="wa-stack wa-gap-xs wa-list-plain">
                {memory.data.themes.map((t) => (
                  <li key={t.key} className="wa-split wa-gap-s">
                    <span>{t.label}</span>
                    <span className="wa-caption-m tm-quiet">
                      {t.count} times · last {formatShortDate(t.lastSeen)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
