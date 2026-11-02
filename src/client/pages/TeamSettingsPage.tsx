import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router";
import type { SprintDto, TeamDetailDto } from "../../shared/api-types";
import { localToday } from "../../shared/dates";
import { SENTIMENTS } from "../../shared/domain";
import { SprintDialog } from "../components/SprintDialog";
import { Avatar } from "../components/ui/Avatar";
import { Button } from "../components/ui/Button";
import { ErrorNotice, PageError, PageLoading } from "../components/ui/Feedback";
import { TextField } from "../components/ui/Field";
import { useRequiredParams } from "../hooks/useRequiredParams";
import { formatRange, percent } from "../lib/format";
import {
  useDeleteSprint,
  useDeleteTeam,
  useMe,
  useRemoveMember,
  useRenameTeam,
  useRotateInvite,
  useSetMemberRole,
  useSprints,
  useTeam,
} from "../lib/queries";
import { SENTIMENT_META } from "../lib/sentiment";
import { settle } from "../lib/settle";
import { isSprintRunning } from "../lib/sprint-utils";
import { paths } from "../router";

export function TeamSettingsPage() {
  const { teamId } = useRequiredParams("teamId");
  const team = useTeam(teamId);
  const { data: me } = useMe();

  if (team.isPending || !me) return <PageLoading />;
  if (team.isError) return <PageError error={team.error} />;

  const isAdmin = team.data.role === "admin";
  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-8 px-4 py-8">
      <h1 className="text-2xl font-semibold tracking-tight">{team.data.name}</h1>
      <SprintHistory teamId={teamId} isAdmin={isAdmin} />
      {isAdmin ? <InviteCard team={team.data} /> : null}
      <MembersCard team={team.data} viewerId={me.user.id} />
      {isAdmin ? <AdminCard team={team.data} /> : null}
    </div>
  );
}

function Card({
  title,
  subtitle,
  children,
  action,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-line bg-surface-1 p-5">
      <header className="mb-4 flex items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold">{title}</h2>
          {subtitle ? <p className="mt-0.5 text-sm text-ink-2">{subtitle}</p> : null}
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

/** Every sprint with its mood split: a cross-sprint comparison at a glance. */
function SprintHistory({ teamId, isAdmin }: { teamId: string; isAdmin: boolean }) {
  const sprints = useSprints(teamId);
  const remove = useDeleteSprint(teamId);
  const [dialog, setDialog] = useState<{ sprint?: SprintDto } | null>(null);
  const today = localToday();

  return (
    <Card
      title="Sprints"
      subtitle="Mood split per sprint, newest first."
      action={
        isAdmin ? (
          <Button size="sm" variant="primary" onClick={() => setDialog({})}>
            New sprint
          </Button>
        ) : undefined
      }
    >
      {sprints.isPending ? (
        <PageLoading />
      ) : sprints.isError ? (
        <ErrorNotice error={sprints.error} />
      ) : sprints.data.length === 0 ? (
        <p className="text-sm text-ink-3">No sprints yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {sprints.data.map((s) => {
            const total = s.counts.good + s.counts.neutral + s.counts.bad;
            return (
              <li
                key={s.id}
                className="grid items-center gap-x-4 gap-y-2 py-3 sm:grid-cols-[1fr_12rem_auto]"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <Link
                      to={paths.board(teamId, s.id)}
                      className="truncate font-medium hover:underline"
                    >
                      {s.name}
                    </Link>
                    {isSprintRunning(s, today) ? (
                      <span className="rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-ink uppercase">
                        Now
                      </span>
                    ) : null}
                  </div>
                  <div className="text-xs text-ink-3">
                    {formatRange(s.startDate, s.endDate)} · {total}{" "}
                    {total === 1 ? "entry" : "entries"}
                  </div>
                </div>
                <div
                  className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-surface-2"
                  role="img"
                  aria-label={
                    total === 0
                      ? "No entries"
                      : SENTIMENTS.map(
                          (k) =>
                            `${percent(s.counts[k], total)} ${SENTIMENT_META[k].label.toLowerCase()}`,
                        ).join(", ")
                  }
                  title={
                    total === 0
                      ? "No entries"
                      : SENTIMENTS.map((k) => `${SENTIMENT_META[k].label} ${s.counts[k]}`).join(
                          " · ",
                        )
                  }
                >
                  {SENTIMENTS.map((k) =>
                    s.counts[k] > 0 ? (
                      <div
                        key={k}
                        className={SENTIMENT_META[k].dot}
                        style={{ flexGrow: s.counts[k] }}
                      />
                    ) : null,
                  )}
                </div>
                <div className="flex gap-1">
                  <Link
                    to={paths.retro(teamId, s.id)}
                    className="rounded-md px-2 py-1 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
                  >
                    Retro
                  </Link>
                  {isAdmin ? (
                    <>
                      <Button size="sm" variant="ghost" onClick={() => setDialog({ sprint: s })}>
                        Edit
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          if (
                            window.confirm(
                              `Delete “${s.name}” and all ${total} of its entries? This can't be undone.`,
                            )
                          ) {
                            remove.mutate(s.id);
                          }
                        }}
                      >
                        Delete
                      </Button>
                    </>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <ErrorNotice error={remove.error} className="mt-3" />
      <SprintDialog
        teamId={teamId}
        open={dialog !== null}
        onClose={() => setDialog(null)}
        {...(dialog?.sprint ? { sprint: dialog.sprint } : {})}
      />
    </Card>
  );
}

function InviteCard({ team }: { team: TeamDetailDto }) {
  const rotate = useRotateInvite(team.id);
  const [copied, setCopied] = useState(false);
  const link = team.inviteCode ? `${window.location.origin}${paths.join(team.inviteCode)}` : "";

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  return (
    <Card title="Invite link" subtitle="Anyone with this link and an account can join the team.">
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          readOnly
          value={link}
          aria-label="Invite link"
          onFocus={(e) => e.currentTarget.select()}
          className="min-w-0 flex-1 rounded-lg border border-line-strong bg-surface-2 px-3 py-2 font-mono text-xs"
        />
        <Button
          variant="primary"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(link);
              setCopied(true);
            } catch {
              window.prompt("Copy the invite link:", link);
            }
          }}
        >
          {copied ? "Copied ✓" : "Copy link"}
        </Button>
        <Button
          busy={rotate.isPending}
          onClick={() => {
            if (window.confirm("Make a new link? The current link will stop working."))
              rotate.mutate();
          }}
        >
          Reset link
        </Button>
      </div>
      <ErrorNotice error={rotate.error} className="mt-3" />
    </Card>
  );
}

function MembersCard({ team, viewerId }: { team: TeamDetailDto; viewerId: string }) {
  const setRole = useSetMemberRole(team.id);
  const remove = useRemoveMember(team.id);
  const navigate = useNavigate();
  const isAdmin = team.role === "admin";

  return (
    <Card
      title={`Members (${team.members.length})`}
      subtitle="Admins manage sprints, members and the invite link."
    >
      <ul className="divide-y divide-line">
        {team.members.map((m) => {
          const isSelf = m.userId === viewerId;
          return (
            <li key={m.userId} className="flex flex-wrap items-center gap-3 py-2.5">
              <Avatar name={m.name} />
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium">
                  {m.name} {isSelf ? <span className="font-normal text-ink-3">(you)</span> : null}
                </div>
                <div className="truncate text-xs text-ink-3">{m.email}</div>
              </div>
              <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xs text-ink-2 capitalize">
                {m.role}
              </span>
              {isAdmin && !isSelf ? (
                <>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setRole.mutate({
                        userId: m.userId,
                        role: m.role === "admin" ? "member" : "admin",
                      })
                    }
                  >
                    {m.role === "admin" ? "Make member" : "Make admin"}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      if (window.confirm(`Remove ${m.name} from the team? Their entries stay.`))
                        remove.mutate(m.userId);
                    }}
                  >
                    Remove
                  </Button>
                </>
              ) : null}
              {isSelf ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    if (!window.confirm(`Leave ${team.name}?`)) return;
                    if ((await settle(remove.mutateAsync(m.userId))).ok) navigate("/");
                  }}
                >
                  Leave
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      <ErrorNotice error={setRole.error ?? remove.error} className="mt-3" />
    </Card>
  );
}

function AdminCard({ team }: { team: TeamDetailDto }) {
  const rename = useRenameTeam(team.id);
  const remove = useDeleteTeam(team.id);
  const navigate = useNavigate();
  const [name, setName] = useState(team.name);

  function onRename(e: FormEvent) {
    e.preventDefault();
    if (name.trim() && name.trim() !== team.name) rename.mutate(name.trim());
  }

  return (
    <Card title="Team settings">
      <form onSubmit={onRename} className="flex items-end gap-2">
        <div className="flex-1">
          <TextField label="Team name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <Button
          type="submit"
          busy={rename.isPending}
          disabled={!name.trim() || name.trim() === team.name}
        >
          Rename
        </Button>
      </form>
      <ErrorNotice error={rename.error} className="mt-3" />
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-danger/30 p-4">
        <div>
          <h3 className="text-sm font-semibold text-danger">Delete team</h3>
          <p className="text-sm text-ink-2">
            Removes every sprint, entry and arrow. This can't be undone.
          </p>
        </div>
        <Button
          variant="danger"
          busy={remove.isPending}
          onClick={async () => {
            const typed = window.prompt(`Type the team name (“${team.name}”) to delete it:`);
            if (typed !== team.name) return;
            if ((await settle(remove.mutateAsync())).ok) navigate("/");
          }}
        >
          Delete team
        </Button>
      </div>
      <ErrorNotice error={remove.error} className="mt-3" />
    </Card>
  );
}
