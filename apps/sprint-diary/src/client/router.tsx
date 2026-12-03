import { createBrowserRouter } from "react-router";
import { AppLayout, RequireAuth } from "./components/AppLayout";
import { RouteError } from "./components/RouteError";
import { BoardPage } from "./pages/BoardPage";
import { HomePage } from "./pages/HomePage";
import { JoinPage } from "./pages/JoinPage";
import { ForwardConfirmLink, LoginRedirect } from "./pages/LoginRedirect";
import { NotFoundPage } from "./pages/NotFoundPage";
import { TeamIndexPage } from "./pages/TeamIndexPage";

export const paths = {
  home: () => "/",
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
      // Signing in happens on accounts.deskdrawer.work; old bookmarks and
      // links go there.
      { path: "/sign-in", element: <LoginRedirect /> },
      { path: "/sign-up", element: <LoginRedirect mode="signup" /> },
      // Sign-in links emailed before central login (token in the fragment).
      { path: "/auth/confirm", element: <ForwardConfirmLink /> },
      { path: "/forgot-password", element: <LoginRedirect next="/" /> },
      { path: "/reset-password", element: <LoginRedirect next="/" /> },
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
