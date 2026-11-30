import "./wa-setup";
import "@fontsource-variable/source-sans-3";
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "./styles/tidemark-theme.css";
import "./styles/app.css";
import "./wa-components";
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router/dom";
import { ApiError } from "./lib/api";
import { drafts } from "./lib/local-drafts";
import { keys } from "./lib/queries";
import { router } from "./router";

/**
 * A 401 anywhere means the session ended. Forget everything cached for the
 * old session and mark the user signed out; RequireAuth then redirects to
 * sign-in, keeping the page as `next`. Unsaved writing stays on the device.
 */
function handleSessionEnd(error: unknown) {
  if (!(error instanceof ApiError) || error.status !== 401) return false;
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
  queryClient.setQueryData(keys.me, null);
  return true;
}

const queryClient: QueryClient = new QueryClient({
  queryCache: new QueryCache({ onError: (error) => void handleSessionEnd(error) }),
  mutationCache: new MutationCache({ onError: (error) => void handleSessionEnd(error) }),
  defaultOptions: {
    queries: {
      staleTime: 15_000,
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
      <wa-toast placement="bottom-center"></wa-toast>
    </QueryClientProvider>
  </StrictMode>,
);

// Drafts saved before they carried their owner can't be attributed to an
// account, so they are never synced or shown to whoever signs in next.
drafts.dropLegacy();
// Writing kept on this device goes up once we know who is signed in, and
// whenever the connection comes back (useDraftSync, under RequireAuth).

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("/sw.js").catch(() => undefined);
  });
  // The service worker asks uncontrolled tabs to open a nudge's screen.
  navigator.serviceWorker.addEventListener("message", (event: MessageEvent) => {
    const data = event.data as { type?: string; url?: string } | null;
    if (
      data?.type === "tidemark:navigate" &&
      typeof data.url === "string" &&
      data.url.startsWith("/")
    ) {
      void router.navigate(data.url);
    }
  });
}
