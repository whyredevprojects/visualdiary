import { type FormEvent, useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { createTeamSchema } from "../../shared/schemas";
import { Button } from "../components/ui/Button";
import { ErrorNotice } from "../components/ui/Feedback";
import { TextField } from "../components/ui/Field";
import { useCreateTeam, useMe } from "../lib/queries";
import { settle } from "../lib/settle";
import { LAST_TEAM_KEY, readLocal } from "../lib/storage";
import { paths } from "../router";

/** Sends people with teams straight to one; otherwise offers onboarding. */
export function HomePage() {
  const { data: me } = useMe();
  if (!me) return null;
  if (me.teams.length > 0) {
    const last = readLocal(LAST_TEAM_KEY);
    const team = me.teams.find((t) => t.id === last) ?? me.teams[0];
    if (team) return <Navigate to={paths.team(team.id)} replace />;
  }
  return <Onboarding firstName={me.user.name.split(" ")[0] ?? me.user.name} />;
}

function Onboarding({ firstName }: { firstName: string }) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Hi {firstName} 👋</h1>
      <p className="mt-2 text-ink-2">
        A visual diary is a shared sprint calendar. Each day, everyone drops a few boxes describing
        what happened and whether it was good, bad or neutral. By the retro, the whole sprint is
        already on the wall.
      </p>
      <div className="mt-10 grid gap-6 sm:grid-cols-2">
        <section className="rounded-2xl border border-line bg-surface-1 p-6">
          <h2 className="font-semibold">Start a team</h2>
          <p className="mt-1 mb-4 text-sm text-ink-2">You'll get an invite link to share.</p>
          <CreateTeamForm />
        </section>
        <section className="rounded-2xl border border-line bg-surface-1 p-6">
          <h2 className="font-semibold">Join a team</h2>
          <p className="mt-1 text-sm text-ink-2">
            Ask a teammate for the team's invite link and open it. It looks like{" "}
            <code className="rounded bg-surface-2 px-1 text-xs">…/join/abc123</code>.
          </p>
        </section>
      </div>
    </div>
  );
}

export function CreateTeamForm({ onCreated }: { onCreated?: () => void }) {
  const createTeam = useCreateTeam();
  const navigate = useNavigate();
  const [error, setError] = useState<string>();

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = createTeamSchema.safeParse({ name: new FormData(e.currentTarget).get("name") });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message);
    setError(undefined);
    const team = await settle(createTeam.mutateAsync(parsed.data.name));
    if (!team.ok) return;
    onCreated?.();
    navigate(paths.team(team.value.id));
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3" noValidate>
      <TextField label="Team name" name="name" placeholder="e.g. Payments squad" error={error} />
      <ErrorNotice error={createTeam.error} />
      <Button type="submit" variant="primary" busy={createTeam.isPending}>
        Create team
      </Button>
    </form>
  );
}
