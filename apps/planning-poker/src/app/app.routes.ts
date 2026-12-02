import { EnvironmentInjector, inject, runInInjectionContext } from "@angular/core";
import type { CanActivateFn, Routes } from "@angular/router";

/** `auth/auth.guard.ts`, loaded with the page so the account code stays out of the initial bundle. */
const signedInGuard: CanActivateFn = (route, state) => {
  const injector = inject(EnvironmentInjector);
  return import("./auth/auth.guard").then((m) =>
    runInInjectionContext(injector, () => m.signedInGuard(route, state)),
  );
};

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
  {
    path: "sign-in",
    title: "Sign in · Planning Poker",
    loadComponent: () =>
      Promise.all([import("./auth/sign-in"), teamElements()]).then(([m]) => m.SignInComponent),
  },
  {
    // Where emailed sign-in links land (/auth/confirm#token=…), as in every product
    path: "auth/confirm",
    title: "Sign in · Planning Poker",
    loadComponent: () =>
      Promise.all([import("./auth/confirm"), teamElements()]).then(([m]) => m.ConfirmComponent),
  },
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
    path: "team/:teamId/session/:sessionId",
    canActivate: [signedInGuard],
    loadComponent: () =>
      Promise.all([import("./teams/team-room"), roomElements(), teamElements()]).then(
        ([m]) => m.TeamRoomComponent,
      ),
  },
  { path: "**", redirectTo: "" },
];
