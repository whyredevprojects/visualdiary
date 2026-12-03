import { useEffect, useRef } from "react";
import { Navigate, Outlet, useLocation } from "react-router";
import { useMe, useUpdateSettings } from "../lib/queries";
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
 * Gate for signed-in routes (lifted from Tidemark). Signed-out visitors go
 * to the central login page, which brings them back to this page; first-time users (no onboardedAt) go
 * to /welcome. A brand-new account still on the default "UTC" zone quietly
 * gets the device's zone: that is detection at sign-up, not a silent change
 * of a chosen zone (later differences are offered, never applied; see the
 * settings slice's ShellBanners).
 */
export function RequireAuth() {
  const me = useMe();
  const location = useLocation();
  const updateSettings = useUpdateSettings();
  const fixedZone = useRef(false);

  const settings = me.data?.settings;
  useEffect(() => {
    if (!settings || fixedZone.current) return;
    const zone = deviceTimeZone();
    if (settings.onboardedAt === null && settings.timeZone === "UTC" && zone && zone !== "UTC") {
      fixedZone.current = true;
      updateSettings.mutate({ timeZone: zone });
    }
  }, [settings, updateSettings]);

  if (me.isPending) return <div className="sg-boot" aria-busy="true" />;
  if (me.isError) {
    return (
      <div className="sg-boot">
        <div className="sg-column">
          <LoadError
            message="Couldn't reach Sandglass. Try again."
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
