import { type FormEvent, useState } from "react";
import { useNavigate } from "react-router";
import type { SprintDto } from "../../shared/api-types";
import { localToday, mondayOf } from "../../shared/dates";
import { LIMITS } from "../../shared/domain";
import { createSprintSchema } from "../../shared/schemas";
import { formatDayLong } from "../lib/format";
import { useCreateSprint, useSprints, useUpdateSprint } from "../lib/queries";
import { settle } from "../lib/settle";
import { nextSprintDefaults } from "../lib/sprint-utils";
import { paths } from "../router";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { ErrorNotice } from "./ui/Feedback";
import { SelectField, TextField } from "./ui/Field";

interface SprintDialogProps {
  teamId: string;
  open: boolean;
  onClose: () => void;
  /** Edit this sprint; omit to create a new one. */
  sprint?: SprintDto;
}

export function SprintDialog({ teamId, open, onClose, sprint }: SprintDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} title={sprint ? "Edit sprint" : "New sprint"}>
      {/* Remount per open so the form starts from fresh defaults. */}
      {open ? <SprintForm teamId={teamId} sprint={sprint} onDone={onClose} /> : null}
    </Dialog>
  );
}

function SprintForm({
  teamId,
  sprint,
  onDone,
}: {
  teamId: string;
  sprint: SprintDto | undefined;
  onDone: () => void;
}) {
  const sprints = useSprints(teamId);
  const create = useCreateSprint(teamId);
  const update = useUpdateSprint(teamId);
  const navigate = useNavigate();
  const defaults = sprint ?? nextSprintDefaults(sprints.data ?? [], localToday());
  const [name, setName] = useState(defaults.name);
  const [startDate, setStartDate] = useState(defaults.startDate);
  const [weeks, setWeeks] = useState(defaults.weeks);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const mutation = sprint ? update : create;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    // Snap whatever date was picked to its week's Monday.
    const parsed = createSprintSchema.safeParse({
      name,
      startDate: startDate && mondayOf(startDate),
      weeks,
    });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0])] ??= issue.message;
      return setErrors(next);
    }
    setErrors({});
    if (sprint) {
      if ((await settle(update.mutateAsync({ sprintId: sprint.id, ...parsed.data }))).ok) onDone();
    } else {
      const created = await settle(create.mutateAsync(parsed.data));
      if (!created.ok) return;
      onDone();
      navigate(paths.board(teamId, created.value.id));
    }
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <TextField
        label="Name"
        value={name}
        maxLength={LIMITS.nameMax}
        onChange={(e) => setName(e.target.value)}
        error={errors.name}
      />
      <div className="grid grid-cols-2 gap-3">
        <TextField
          label="Starts"
          type="date"
          value={startDate}
          onChange={(e) => setStartDate(e.target.value)}
          error={errors.startDate}
          hint={startDate ? `Week of ${formatDayLong(mondayOf(startDate))}` : "Pick a date"}
        />
        <SelectField
          label="Length"
          value={weeks}
          onChange={(e) => setWeeks(Number(e.target.value))}
          error={errors.weeks}
        >
          {Array.from({ length: LIMITS.sprintWeeksMax }, (_, i) => i + 1).map((w) => (
            <option key={w} value={w}>
              {w} {w === 1 ? "week" : "weeks"}
            </option>
          ))}
        </SelectField>
      </div>
      <ErrorNotice error={mutation.error} />
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button type="submit" variant="primary" busy={mutation.isPending}>
          {sprint ? "Save" : "Create sprint"}
        </Button>
      </div>
    </form>
  );
}
