import { useQueryClient } from "@tanstack/react-query";
import { signOut as signOutEverywhere } from "@workspace/accounts/client/core";
import { useState } from "react";
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from "react-router";
import { keys, useMe } from "../lib/queries";
import { showToast } from "../lib/toasts";
import { LoginRedirect } from "../pages/LoginRedirect";
import { paths } from "../router";
import { ProfileDialog } from "./ProfileDialog";
import { Avatar } from "./ui/Avatar";
import { PageError, PageLoading } from "./ui/Feedback";

/**
 * Gate for signed-in routes: sends anonymous visitors to the central login
 * page, which brings them back here.
 */
export function RequireAuth() {
  const me = useMe();
  const location = useLocation();
  if (me.isPending) return <PageLoading />;
  if (me.isError) return <PageError error={me.error} />;
  if (!me.data) return <LoginRedirect next={location.pathname + location.search} />;
  return <Outlet />;
}

export function AppLayout() {
  const { data: me } = useMe();
  const teamMatch = useMatch({ path: "/teams/:teamId", end: false });
  const teamId = teamMatch?.params.teamId;
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const onSettings = useMatch("/teams/:teamId/settings") !== null;
  const [profileOpen, setProfileOpen] = useState(false);

  if (!me) return null;
  const currentTeam = me.teams.find((t) => t.id === teamId);

  /** Signs this browser out of every Desk Drawer app. */
  async function signOut() {
    try {
      await signOutEverywhere();
    } catch {
      // Still signed in on the server: don't pretend otherwise.
      showToast("Couldn't sign you out. Please try again.");
      return;
    }
    queryClient.clear();
    queryClient.setQueryData(keys.me, null);
    navigate(paths.home(), { replace: true });
  }

  return (
    <div className="flex min-h-screen flex-col">
      <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1600px] items-center gap-2 px-3 sm:gap-3 sm:px-4">
          <Link to="/" className="flex shrink-0 items-center gap-2 font-semibold">
            <img src="/favicon.svg" alt="" className="size-6" />
            <span className="hidden sm:inline">Visual Diary</span>
          </Link>

          {me.teams.length > 0 ? (
            <>
              <span className="hidden text-line-strong sm:inline" aria-hidden="true">
                /
              </span>
              <label className="sr-only" htmlFor="team-switcher">
                Team
              </label>
              <select
                id="team-switcher"
                value={currentTeam?.id ?? ""}
                onChange={(e) => e.target.value && navigate(paths.team(e.target.value))}
                className="max-w-[7.5rem] min-w-0 truncate rounded-md bg-transparent py-1 pr-1 text-sm font-medium hover:bg-surface-2 sm:max-w-[12rem]"
              >
                {currentTeam ? null : <option value="">Choose a team…</option>}
                {me.teams.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </>
          ) : null}

          {currentTeam ? (
            <nav className="flex shrink-0 items-center text-sm sm:ml-2 sm:gap-1" aria-label="Team">
              <NavLink
                to={paths.team(currentTeam.id)}
                // Active on the team root and on every sprint page.
                className={() =>
                  `rounded-md px-2 py-1.5 sm:px-2.5 ${!onSettings ? "bg-surface-2 text-ink" : "text-ink-2 hover:text-ink"}`
                }
              >
                Diary
              </NavLink>
              <NavLink
                to={paths.teamSettings(currentTeam.id)}
                className={({ isActive }) =>
                  `rounded-md px-2 py-1.5 sm:px-2.5 ${isActive ? "bg-surface-2 text-ink" : "text-ink-2 hover:text-ink"}`
                }
              >
                Team
              </NavLink>
            </nav>
          ) : null}

          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="flex items-center gap-2 rounded-md px-1.5 py-1 text-sm text-ink-2 hover:bg-surface-2 hover:text-ink"
              aria-label="Edit your profile"
            >
              <Avatar name={me.user.name} size="sm" />
              <span className="hidden md:inline">{me.user.name}</span>
            </button>
            <button
              type="button"
              onClick={signOut}
              className="rounded-md px-2 py-1.5 text-sm whitespace-nowrap text-ink-2 hover:bg-surface-2 hover:text-ink"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>
      <main className="flex-1">
        <Outlet />
      </main>
      <ProfileDialog
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        name={me.user.name}
        email={me.user.email}
      />
    </div>
  );
}
