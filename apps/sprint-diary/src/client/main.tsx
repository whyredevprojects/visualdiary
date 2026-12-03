import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router/dom";
import { Toaster } from "./components/Toaster";
import { ApiError, errorMessage } from "./lib/api";
import { keys } from "./lib/queries";
import { showToast } from "./lib/toasts";
import { router } from "./router";
import "./styles.css";

/**
 * A 401 anywhere means the session ended (expired, revoked, signed out in
 * another tab). Forget everything cached for the old session and mark the
 * user signed out; RequireAuth then sends them to the central login page, keeping the page
 * as `next`.
 */
function handleSessionEnd(error: unknown) {
  if (!(error instanceof ApiError) || error.status !== 401) return false;
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
  queryClient.setQueryData(keys.me, null);
  return true;
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (error) => void handleSessionEnd(error) }),
  mutationCache: new MutationCache({
    onError: (error, _vars, _ctx, mutation) => {
      if (handleSessionEnd(error)) return;
      // Mutations that opt in report failures globally (see lib/queries.ts).
      if (mutation.meta?.toastErrors) showToast(errorMessage(error));
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      // Client errors (401/403/404) won't fix themselves on retry.
      retry: (count, error) =>
        !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
    },
  },
});

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <Toaster />
    </QueryClientProvider>
  </StrictMode>,
);
