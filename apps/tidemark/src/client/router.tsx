import { createBrowserRouter, Navigate } from "react-router";
import { RequireAuth } from "./components/RequireAuth";
import { RouteError } from "./components/RouteError";
import { Shell } from "./components/Shell";
import { ConfirmLinkPage, SignInPage, SignUpPage } from "./pages/AuthPages";
import { DayPage } from "./pages/DayPage";
import { JournalPage } from "./pages/JournalPage";
import { LandingPage } from "./pages/LandingPage";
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
      { path: "/sign-in", element: <SignInPage /> },
      { path: "/sign-up", element: <SignUpPage /> },
      // Emailed sign-in links land here (token in the fragment).
      { path: "/auth/confirm", element: <ConfirmLinkPage /> },
      // Sign-in is passwordless; old password-reset links land on sign-in.
      { path: "/forgot-password", element: <Navigate to="/sign-in" replace /> },
      { path: "/reset-password", element: <Navigate to="/sign-in" replace /> },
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
