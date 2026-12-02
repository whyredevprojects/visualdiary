/**
 * Onboarding: schedule, pay period, reminders (concept §3 "Onboarding").
 * OWNED BY THE `settings_pwa` SLICE. Foundation stub: one button that marks
 * onboarding done, so new accounts are never stuck here.
 */

import { useLocation, useNavigate } from "react-router";
import { Wordmark } from "../components/Shell";
import { usePageTitle } from "../hooks/usePageTitle";
import { useMarkOnboarded } from "../lib/queries";
import { paths } from "../paths";

export function WelcomePage() {
  usePageTitle("Welcome");
  const navigate = useNavigate();
  const location = useLocation();
  const markOnboarded = useMarkOnboarded();
  const state = location.state as { next?: unknown } | null;
  const next = typeof state?.next === "string" ? state.next : paths.now();
  return (
    <div className="sg-boot">
      <main id="main" className="sg-column wa-stack wa-gap-l">
        <Wordmark />
        <h1 className="wa-heading-xl">Welcome to Sandglass</h1>
        <p>Clock in, watch the day run down to zero, and have your timesheet filled in.</p>
        <div>
          <wa-button
            variant="brand"
            size="l"
            loading={markOnboarded.isPending}
            onClick={() =>
              markOnboarded.mutate(undefined, {
                onSuccess: () => navigate(next, { replace: true }),
              })
            }
          >
            Get started
          </wa-button>
        </div>
      </main>
    </div>
  );
}
