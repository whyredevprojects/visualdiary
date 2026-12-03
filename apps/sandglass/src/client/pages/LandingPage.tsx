import { Navigate } from "react-router";
import { Wordmark } from "../components/Shell";
import { useMe } from "../lib/queries";
import { paths } from "../paths";

/** Signed-out front door. Signed-in visitors go straight to Now. */
export function LandingPage() {
  const me = useMe();
  if (me.data) return <Navigate to={paths.now()} replace />;

  return (
    <div className="sg-landing">
      <header className="sg-landing-top wa-split">
        <Wordmark />
        <wa-button appearance="plain" variant="neutral" href={paths.signIn()}>
          Sign in
        </wa-button>
      </header>
      <main id="main" className="sg-landing-main wa-stack wa-gap-2xl">
        <section className="sg-landing-hero wa-dark wa-stack wa-gap-l">
          <h1 className="sg-landing-title">Clock in. The hours are yours.</h1>
          <p className="wa-body-l">
            Sandglass shows how much of the day you still have to work with, keeps the week even,
            and has your timesheet filled in before it's due.
          </p>
          <div className="wa-cluster wa-gap-s">
            <wa-button variant="brand" size="l" href={paths.signUp()}>
              Start the clock
            </wa-button>
            <wa-button appearance="plain" variant="neutral" size="l" href={paths.signIn()}>
              Sign in
            </wa-button>
          </div>
        </section>
        <section aria-labelledby="how" className="wa-grid wa-gap-l sg-landing-points">
          <h2 id="how" className="wa-visually-hidden">
            How it works
          </h2>
          <div className="wa-stack wa-gap-xs">
            <h3 className="wa-heading-s">One tap in, one tap out</h3>
            <p className="sg-quiet">Lunch, stepping out and done for the day are each one tap.</p>
          </div>
          <div className="wa-stack wa-gap-xs">
            <h3 className="wa-heading-s">The week stays even</h3>
            <p className="sg-quiet">A short Monday shows up as the time to stay on Tuesday.</p>
          </div>
          <div className="wa-stack wa-gap-xs">
            <h3 className="wa-heading-s">Timesheet, already done</h3>
            <p className="sg-quiet">Decimal hours per day, copied in one go.</p>
          </div>
        </section>
      </main>
    </div>
  );
}
