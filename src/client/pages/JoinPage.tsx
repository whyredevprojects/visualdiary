import { Link, Navigate, useNavigate } from "react-router";
import { Button } from "../components/ui/Button";
import { ErrorNotice, PageLoading } from "../components/ui/Feedback";
import { useRequiredParams } from "../hooks/useRequiredParams";
import { useAcceptInvite, useInvite } from "../lib/queries";
import { settle } from "../lib/settle";
import { paths } from "../router";

export function JoinPage() {
  const { code } = useRequiredParams("code");
  const invite = useInvite(code);
  const accept = useAcceptInvite();
  const navigate = useNavigate();

  if (invite.isPending) return <PageLoading />;
  if (invite.isError) {
    return (
      <div className="mx-auto max-w-md px-4 py-24 text-center">
        <h1 className="text-xl font-semibold">This invite link doesn't work</h1>
        <p className="mt-2 text-sm text-ink-2">
          It may have been replaced by a newer link. Ask a team admin for the current one.
        </p>
        <Link to="/" className="mt-6 inline-block text-sm font-medium underline">
          Go home
        </Link>
      </div>
    );
  }
  if (invite.data.alreadyMember) return <Navigate to={paths.team(invite.data.teamId)} replace />;

  return (
    <div className="mx-auto max-w-md px-4 py-24 text-center">
      <p className="text-sm text-ink-2">You've been invited to join</p>
      <h1 className="mt-1 text-2xl font-semibold">{invite.data.teamName}</h1>
      <ErrorNotice error={accept.error} className="mt-6" />
      <Button
        variant="primary"
        className="mt-6"
        busy={accept.isPending}
        onClick={async () => {
          const joined = await settle(accept.mutateAsync(code));
          if (joined.ok) navigate(paths.team(joined.value.teamId), { replace: true });
        }}
      >
        Join team
      </Button>
    </div>
  );
}
