import type { Routes } from "@angular/router";

export const routes: Routes = [
  {
    path: "",
    loadComponent: () => import("./landing/landing").then((m) => m.LandingComponent),
  },
  {
    path: "room/:code",
    loadComponent: () =>
      Promise.all([import("./room/room"), import("./room/web-awesome")]).then(
        ([m]) => m.RoomComponent,
      ),
  },
];
