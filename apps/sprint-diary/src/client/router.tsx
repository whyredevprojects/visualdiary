import { createBrowserRouter, Navigate } from "react-router";
import { AppLayout, RequireAuth } from "./components/AppLayout";
import { RouteError } from "./components/RouteError";
import { ConfirmLinkPage, SignInPage, SignUpPage } from "./pages/AuthPages";
import { BoardPage } from "./pages/BoardPage";
import { HomePage } from "./pages/HomePage";
import { JoinPage } from "./pages/JoinPage";
import { NotFoundPage } from "./pages/NotFoundPage";
import { TeamIndexPage } from "./pages/TeamIndexPage";

export const paths = {
  home: () => "/",
  signIn: (next?: string) => (next ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in"),
  signUp: (next?: string) => (next ? `/sign-up?next=${encodeURIComponent(next)}` : "/sign-up"),
  join: (code: string) => `/join/${code}`,
  team: (teamId: string) => `/teams/${teamId}`,
  teamSettings: (teamId: string) => `/teams/${teamId}/settings`,
  board: (teamId: string, sprintId: string) => `/teams/${teamId}/sprints/${sprintId}`,
  retro: (teamId: string, sprintId: string) => `/teams/${teamId}/sprints/${sprintId}/retro`,
};

export const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    children: [
      { path: "/sign-in", element: <SignInPage /> },
      { path: "/sign-up", element: <SignUpPage /> },
      // Emailed sign-in links land here (token in the fragment).
      { path: "/auth/confirm", element: <ConfirmLinkPage /> },
      // Sign-in is passwordless; old password-reset links land on sign-in.
      { path: "/forgot-password", element: <Navigate to="/sign-in" replace /> },
      { path: "/reset-password", element: <Navigate to="/sign-in" replace /> },
      {
        element: <RequireAuth />,
        children: [
          {
            element: <AppLayout />,
            children: [
              { path: "/", element: <HomePage /> },
              { path: "/join/:code", element: <JoinPage /> },
              { path: "/teams/:teamId", element: <TeamIndexPage /> },
              // Less frequently used pages load on demand to keep the daily
              // logging path light.
              {
                path: "/teams/:teamId/settings",
                lazy: async () => ({
                  Component: (await import("./pages/TeamSettingsPage")).TeamSettingsPage,
                }),
              },
              { path: "/teams/:teamId/sprints/:sprintId", element: <BoardPage /> },
              {
                path: "/teams/:teamId/sprints/:sprintId/retro",
                lazy: async () => ({ Component: (await import("./pages/RetroPage")).RetroPage }),
              },
              { path: "*", element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
]);
