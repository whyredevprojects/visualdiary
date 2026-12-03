import { forwardConfirmLink, goToLogin } from "@workspace/accounts/client/core";
import { useEffect, useRef } from "react";
import { useSearchParams } from "react-router";
import { PageLoading } from "../components/ui/Feedback";

/** Runs `leave` once (StrictMode mounts twice) and shows a loading screen meanwhile. */
function useLeaveOnce(leave: () => void) {
  const left = useRef(false);
  useEffect(() => {
    if (left.current) return;
    left.current = true;
    leave();
  });
}

/**
 * Leaves for the central login page (accounts.deskdrawer.work), coming back
 * to `next`: the given path, else the `?next=` of old /sign-in and /sign-up
 * bookmarks, else "/".
 */
export function LoginRedirect({ next, mode }: { next?: string; mode?: "signup" }) {
  const [params] = useSearchParams();
  const target = next ?? params.get("next") ?? "/";
  useLeaveOnce(() => goToLogin(target, mode ? { mode } : {}));
  return <PageLoading label="Signing in…" />;
}

/**
 * /auth/confirm#token=…: sign-in links emailed by Sprint Diary before
 * central login. Hands the link (the token stays in the fragment) to the
 * central confirm page.
 */
export function ForwardConfirmLink() {
  useLeaveOnce(forwardConfirmLink);
  return <PageLoading label="Signing in…" />;
}
