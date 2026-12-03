import { createBrowserRouter, Navigate } from "react-router";
import { RequireAuth } from "./components/RequireAuth";
import { RouteError } from "./components/RouteError";
import { Shell } from "./components/Shell";
import { DayPage } from "./pages/DayPage";
import { JournalPage } from "./pages/JournalPage";
import { LandingPage } from "./pages/LandingPage";
import { ForwardConfirmLink, LoginRedirect } from "./pages/LoginRedirect";
import { NotFoundPage } from "./pages/NotFoundPage";
import { SupportPage } from "./pages/SupportPage";
import { TodayPage } from "./pages/TodayPage";
import { WritePage } from "./pages/WritePage";
import { paths } from "./paths";

export const router = createBrowserRouter([
  {
    errorElement: <RouteError />,
    hydrateFallbackElement: <div className="tm-boot" aria-busy="true" />,
    children: [
      { path: "/", element: <LandingPage /> },
      // Sign-in lives on accounts.deskdrawer.work; these keep old bookmarks working.
      { path: "/sign-in", element: <LoginRedirect /> },
      { path: "/sign-up", element: <LoginRedirect mode="signup" /> },
      // Links emailed before central login (token in the fragment).
      { path: "/auth/confirm", element: <ForwardConfirmLink /> },
      // Sign-in is passwordless; old password-reset links go to sign-in.
      { path: "/forgot-password", element: <LoginRedirect next="/" /> },
      { path: "/reset-password", element: <LoginRedirect next="/" /> },
      { path: "/support", element: <SupportPage /> },
      {
        element: <RequireAuth />,
        children: [
          {
            path: "/welcome",
            lazy: async () => ({ Component: (await import("./pages/WelcomePage")).WelcomePage }),
          },
          { path: "/write/:type/:date?", element: <WritePage /> },
          // Route state, not a query string: a reload or Back doesn't reopen the composer.
          { path: "/jot", element: <Navigate to={paths.today()} replace state={{ jot: true }} /> },
          {
            path: "/review/:type/:key",
            lazy: async () => ({ Component: (await import("./pages/ReviewPage")).ReviewPage }),
          },
          {
            element: <Shell />,
            children: [
              { path: "/today", element: <TodayPage /> },
              { path: "/journal", element: <JournalPage /> },
              { path: "/journal/:date", element: <DayPage /> },
              {
                path: "/insights",
                lazy: async () => ({
                  Component: (await import("./pages/InsightsPage")).InsightsPage,
                }),
              },
              {
                path: "/settings",
                lazy: async () => ({
                  Component: (await import("./pages/SettingsPage")).SettingsPage,
                }),
              },
              {
                path: "/settings/coach/memory",
                lazy: async () => ({
                  Component: (await import("./pages/CoachMemoryPage")).CoachMemoryPage,
                }),
              },
              { path: "*", element: <NotFoundPage /> },
            ],
          },
        ],
      },
    ],
  },
]);
