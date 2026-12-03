import { useEffect } from "react";
import { createBrowserRouter, Navigate, useLocation, useNavigate } from "react-router";
import { useClient } from "./hooks";
import { ConfirmPage } from "./pages/ConfirmPage";
import { ContinuePage } from "./pages/ContinuePage";
import { LoginPage } from "./pages/LoginPage";
import { ErrorPage, NotFoundPage, SignedOutPage } from "./pages/StatusPages";

/** `/`: the account page when signed in, the sign-in page otherwise. */
function Root() {
  const client = useClient();
  const navigate = useNavigate();
  useEffect(() => {
    let cancelled = false;
    client.session().then(
      (user) => !cancelled && navigate(user ? "/account" : "/login", { replace: true }),
      () => !cancelled && navigate("/login", { replace: true }),
    );
    return () => {
      cancelled = true;
    };
  }, [client, navigate]);
  return null;
}

/** Old links and the design doc's name for the page. */
function SignInAlias() {
  const { search } = useLocation();
  return <Navigate to={`/login${search}`} replace />;
}

export const routes = [
  {
    errorElement: <ErrorPage />,
    children: [
      { path: "/", element: <Root /> },
      { path: "/login", element: <LoginPage /> },
      { path: "/sign-in", element: <SignInAlias /> },
      { path: "/auth/confirm", element: <ConfirmPage /> },
      { path: "/continue", element: <ContinuePage /> },
      {
        path: "/account",
        lazy: async () => ({ Component: (await import("./pages/AccountPage")).AccountPage }),
      },
      { path: "/signed-out", element: <SignedOutPage /> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
];

export const router = createBrowserRouter(routes);
