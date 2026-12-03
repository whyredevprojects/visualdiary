import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { useMe, useUpdateSettings } from "../lib/queries";
import { syncLocalDrafts } from "../lib/sync";
import { LoginRedirect } from "../pages/LoginRedirect";
import { paths } from "../paths";
import { LoadError } from "./ui";

/** The device's IANA zone, or null if the browser won't say. */
export function deviceTimeZone(): string | null {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    return null;
  }
}

/**
 * Sends the signed-in user's own device drafts (offline writing, failed
 * saves) to the server: when they are known, and whenever the browser comes
 * back online.
 */
function useDraftSync(userId: string | null) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    const sync = () => void syncLocalDrafts(qc, userId);
    sync();
    window.addEventListener("online", sync);
    return () => window.removeEventListener("online", sync);
  }, [qc, userId]);
}

/**
 * Gate for signed-in routes. Signed-out visitors go to the central login
 * page, which brings them back to this page; first-time users (no onboardedAt) go to /welcome. A brand-new
 * account still on the default "UTC" zone quietly gets the device's zone:
 * that is detection at sign-up, not a silent change of a chosen zone.
 */
export function RequireAuth() {
  const me = useMe();
  const location = useLocation();
  const updateSettings = useUpdateSettings();
  const fixedZone = useRef(false);
  useDraftSync(me.data?.user.id ?? null);

  const settings = me.data?.settings;
  useEffect(() => {
    if (!settings || fixedZone.current) return;
    const zone = deviceTimeZone();
    if (settings.onboardedAt === null && settings.timeZone === "UTC" && zone && zone !== "UTC") {
      fixedZone.current = true;
      updateSettings.mutate({ timeZone: zone });
    }
  }, [settings, updateSettings]);

  if (me.isPending) return <div className="tm-boot" aria-busy="true" />;
  if (me.isError) {
    return (
      <div className="tm-boot">
        <div className="tm-column">
          <LoadError
            message="Couldn't reach Tidemark. Try again."
            onRetry={() => void me.refetch()}
          />
        </div>
      </div>
    );
  }
  if (!me.data) return <LoginRedirect next={location.pathname + location.search} />;
  if (me.data.settings.onboardedAt === null && location.pathname !== paths.welcome()) {
    return (
      <Navigate
        to={paths.welcome()}
        replace
        state={{ next: location.pathname + location.search }}
      />
    );
  }
  return <Outlet />;
}
