import { EnvironmentInjector, inject, runInInjectionContext } from "@angular/core";
import type {
  ActivatedRouteSnapshot,
  CanActivateFn,
  RouterStateSnapshot,
  Routes,
} from "@angular/router";

type AuthGuards = typeof import("./auth/auth.guard");

/** A guard from `auth/auth.guard.ts`, loaded on use: account code stays out of the initial bundle. */
const lazyGuard =
  (
    pick: (
      m: AuthGuards,
    ) => (route: ActivatedRouteSnapshot, state: RouterStateSnapshot) => boolean | Promise<boolean>,
  ): CanActivateFn =>
  (route, state) => {
    const injector = inject(EnvironmentInjector);
    return import("./auth/auth.guard").then((m) =>
      runInInjectionContext(injector, () => pick(m)(route, state)),
    );
  };

const signedInGuard = lazyGuard((m) => m.signedInGuard);

// Every page is lazy (initial bundle budget). Account and team pages also load
// shared/web-awesome-teams.ts, the Web Awesome elements they add.
const teamElements = () => import("./shared/web-awesome-teams");
const roomElements = () => import("./room/web-awesome");

export const routes: Routes = [
  {
    path: "",
    loadComponent: () =>
      Promise.all([import("./landing/landing"), teamElements()]).then(([m]) => m.LandingComponent),
  },
  {
    path: "room/:code",
    loadComponent: () =>
      Promise.all([import("./room/room"), roomElements()]).then(([m]) => m.RoomComponent),
  },
  // Signing in happens on the central login page (accounts.deskdrawer.work). These two paths
  // only forward there, for old bookmarks and for sign-in links emailed before the move.
  { path: "sign-in", canActivate: [lazyGuard((m) => m.signInRedirect)], children: [] },
  { path: "auth/confirm", canActivate: [lazyGuard((m) => m.confirmRedirect)], children: [] },
  {
    path: "join/:token",
    title: "Join a team · Planning Poker",
    canActivate: [signedInGuard],
    loadComponent: () =>
      Promise.all([import("./teams/join"), teamElements()]).then(([m]) => m.JoinTeamComponent),
  },
  {
    path: "team/:teamId",
    canActivate: [signedInGuard],
    loadComponent: () =>
      Promise.all([import("./teams/team-page"), teamElements()]).then(([m]) => m.TeamPageComponent),
  },
  {
    path: "team/:teamId/room/:roomId",
    canActivate: [signedInGuard],
    loadComponent: () =>
      Promise.all([import("./teams/team-room-page"), roomElements(), teamElements()]).then(
        ([m]) => m.TeamRoomPageComponent,
      ),
  },
  // Old session links: replaced by the session's room URL
  {
    path: "team/:teamId/session/:sessionId",
    canActivate: [signedInGuard],
    loadComponent: () =>
      Promise.all([import("./teams/session-redirect"), teamElements()]).then(
        ([m]) => m.SessionRedirectComponent,
      ),
  },
  { path: "**", redirectTo: "" },
];
