/**
 * Routes. Feature pages are lazy so each feature's code
 * splits on its own; a slice changes its page file, never this one.
 */

import { createBrowserRouter, Navigate } from "react-router";
import { RequireAuth } from "./components/RequireAuth";
import { RouteError } from "./components/RouteError";
import { Shell } from "./components/Shell";
import { LandingPage } from "./pages/LandingPage";
import { ForwardConfirmLink, LoginRedirect } from "./pages/LoginRedirect";
import { NotFoundPage } from "./pages/NotFoundPage";
import { NowPage } from "./pages/NowPage";

export const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    hydrateFallbackElement: <div className="sg-boot" aria-busy="true" />,
    children: [
      { path: "/", element: <LandingPage /> },
      // Sign-in lives on accounts.deskdrawer.work; these keep old bookmarks working.
      { path: "/sign-in", element: <LoginRedirect /> },
      { path: "/sign-up", element: <LoginRedirect mode="signup" /> },
      // Links emailed before central login (token in the fragment).
      { path: "/auth/confirm", element: <ForwardConfirmLink /> },
      {
        element: <RequireAuth />,
        children: [
          {
            path: "/welcome",
            lazy: async () => ({ Component: (await import("./pages/WelcomePage")).WelcomePage }),
          },
          {
            element: <Shell />,
            children: [
              // Now is the home screen: loaded eagerly so it opens instantly.
              { path: "/now", element: <NowPage /> },
              {
                path: "/timesheet/:periodStart?",
                lazy: async () => ({
                  Component: (await import("./pages/TimesheetPage")).TimesheetPage,
                }),
              },
              {
                path: "/history",
                lazy: async () => ({
                  Component: (await import("./pages/HistoryPage")).HistoryPage,
                }),
              },
              {
                path: "/history/:date",
                lazy: async () => ({ Component: (await import("./pages/DayPage")).DayPage }),
              },
              {
                path: "/stats",
                lazy: async () => ({ Component: (await import("./pages/StatsPage")).StatsPage }),
              },
              {
                path: "/tags",
                lazy: async () => ({ Component: (await import("./pages/TagsPage")).TagsPage }),
              },
              {
                path: "/settings",
                lazy: async () => ({
                  Component: (await import("./pages/SettingsPage")).SettingsPage,
                }),
              },
              { path: "/today", element: <Navigate to="/now" replace /> },
              { path: "*", element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
]);
