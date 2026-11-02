import { type ReactNode, useState } from "react";
import { NavLink, useNavigate } from "react-router";
import type { BoardDto } from "../../shared/api-types";
import { formatRange } from "../lib/format";
import { useSprints } from "../lib/queries";
import { paths } from "../router";
import { SprintDialog } from "./SprintDialog";
import { Button } from "./ui/Button";

interface SprintHeaderProps {
  board: BoardDto;
  view: "diary" | "retro";
  actions?: ReactNode;
}

/** Sprint switcher, Diary/Retro tabs and admin sprint actions. */
export function SprintHeader({ board, view, actions }: SprintHeaderProps) {
  const { sprint, team } = board;
  const sprints = useSprints(team.id);
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"new" | "edit" | null>(null);
  const isAdmin = team.role === "admin";
  const tab = (active: boolean) =>
    `rounded-md px-3 py-1.5 text-sm font-medium ${active ? "bg-surface-1 text-ink shadow-sm" : "text-ink-2 hover:text-ink"}`;

  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <div className="min-w-0">
        <label htmlFor="sprint-switcher" className="sr-only">
          Sprint
        </label>
        <select
          id="sprint-switcher"
          value={sprint.id}
          onChange={(e) =>
            navigate(
              view === "retro"
                ? paths.retro(team.id, e.target.value)
                : paths.board(team.id, e.target.value),
            )
          }
          className="-ml-1 max-w-full truncate rounded-md bg-transparent px-1 text-xl font-semibold tracking-tight hover:bg-surface-2"
        >
          {(sprints.data ?? [sprint]).map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <p className="text-sm text-ink-2">
          {formatRange(sprint.startDate, sprint.endDate)} · {sprint.weeks}{" "}
          {sprint.weeks === 1 ? "week" : "weeks"}
        </p>
      </div>

      <nav className="flex rounded-lg bg-surface-2 p-1" aria-label="Sprint view">
        <NavLink
          to={paths.board(team.id, sprint.id)}
          end
          className={({ isActive }) => tab(isActive)}
        >
          Diary
        </NavLink>
        <NavLink to={paths.retro(team.id, sprint.id)} className={({ isActive }) => tab(isActive)}>
          Retro
        </NavLink>
      </nav>

      <div className="ml-auto flex flex-wrap items-center gap-2">
        {actions}
        {isAdmin ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => setDialog("edit")}>
              Edit sprint
            </Button>
            <Button size="sm" onClick={() => setDialog("new")}>
              New sprint
            </Button>
          </>
        ) : null}
      </div>

      <SprintDialog teamId={team.id} open={dialog === "new"} onClose={() => setDialog(null)} />
      <SprintDialog
        teamId={team.id}
        open={dialog === "edit"}
        sprint={sprint}
        onClose={() => setDialog(null)}
      />
    </div>
  );
}
