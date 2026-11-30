import { useEffect, useState } from "react";
import { Navigate } from "react-router";
import { localToday } from "../../shared/dates";
import { SprintDialog } from "../components/SprintDialog";
import { Button } from "../components/ui/Button";
import { EmptyState, PageError, PageLoading } from "../components/ui/Feedback";
import { useRequiredParams } from "../hooks/useRequiredParams";
import { useSprints, useTeam } from "../lib/queries";
import { pickCurrentSprint } from "../lib/sprint-utils";
import { LAST_TEAM_KEY, writeLocal } from "../lib/storage";
import { paths } from "../router";

/** /teams/:teamId — opens the current sprint, or helps create the first one. */
export function TeamIndexPage() {
  const { teamId } = useRequiredParams("teamId");
  const team = useTeam(teamId);
  const sprints = useSprints(teamId);
  const [creating, setCreating] = useState(false);

  useEffect(() => writeLocal(LAST_TEAM_KEY, teamId), [teamId]);

  if (team.isPending || sprints.isPending) return <PageLoading />;
  if (team.isError) return <PageError error={team.error} />;
  if (sprints.isError) return <PageError error={sprints.error} />;

  const current = pickCurrentSprint(sprints.data, localToday());
  if (current) return <Navigate to={paths.board(teamId, current.id)} replace />;

  const isAdmin = team.data.role === "admin";
  return (
    <div className="mx-auto max-w-2xl px-4 py-16">
      <h1 className="mb-6 text-2xl font-semibold">{team.data.name}</h1>
      <EmptyState title="No sprints yet">
        <p className="max-w-sm text-sm text-ink-2">
          {isAdmin
            ? "Create the first sprint and the diary opens for everyone on the team."
            : "A team admin needs to create the first sprint. Check back soon."}
        </p>
        {isAdmin ? (
          <Button variant="primary" onClick={() => setCreating(true)}>
            Create first sprint
          </Button>
        ) : null}
      </EmptyState>
      <SprintDialog teamId={teamId} open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}
