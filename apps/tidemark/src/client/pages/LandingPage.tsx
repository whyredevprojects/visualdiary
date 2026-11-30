import { Link, Navigate } from "react-router";
import { Stone, TypeLabel } from "../components/entries";
import { Wordmark } from "../components/Shell";
import { useMe } from "../lib/queries";
import { paths } from "../paths";

const PANELS = [
  {
    type: "morning",
    title: "In the morning",
    text: "Pick up last night's thought and set one intention for the day.",
  },
  {
    type: "evening",
    title: "In the evening",
    text: "Three short questions about the day. A line each is enough.",
  },
  {
    type: "week",
    title: "Each week and month",
    text: "A wider look back, with your own entries beside you as you write.",
  },
] as const;

export function LandingPage() {
  const me = useMe();
  if (me.data) return <Navigate to={paths.today()} replace />;

  return (
    <div className="tm-landing">
      <header className="tm-landing-top wa-split">
        <Wordmark />
        <wa-button appearance="plain" variant="neutral" href={paths.signIn()}>
          Sign in
        </wa-button>
      </header>
      <main id="main" className="tm-landing-main wa-stack wa-gap-3xl">
        <section className="tm-hero wa-stack wa-gap-l">
          <h1 className="tm-hero-title">A quiet moment at each end of the working day.</h1>
          <p className="wa-body-l tm-quiet">
            Tidemark is a private work journal. Two minutes in the morning, two in the evening, and
            a wider look back each week and month. No streaks, no scores.
          </p>
          <div className="wa-cluster wa-gap-s">
            <wa-button variant="brand" size="l" href={paths.signUp()}>
              Start reflecting
            </wa-button>
            <wa-button appearance="plain" variant="neutral" size="l" href={paths.signIn()}>
              Sign in
            </wa-button>
          </div>
        </section>

        <section aria-labelledby="how" className="wa-stack wa-gap-l">
          <h2 id="how" className="wa-visually-hidden">
            How it works
          </h2>
          <div className="wa-grid wa-gap-l tm-panels">
            {PANELS.map((p) => (
              <wa-card key={p.type} appearance="plain" className="tm-panel">
                <div className="wa-stack wa-gap-s">
                  <TypeLabel type={p.type} />
                  <h3 className="wa-heading-m">{p.title}</h3>
                  <p className="wa-body-m tm-quiet">{p.text}</p>
                </div>
              </wa-card>
            ))}
          </div>
        </section>

        <section aria-labelledby="sample" className="wa-stack wa-gap-m tm-sample">
          <h2 id="sample" className="wa-caption-m tm-quiet">
            A sample evening
          </h2>
          <wa-card appearance="outlined" className="tm-entry-card tm-accent-evening">
            <div slot="header">
              <TypeLabel type="evening" suffix="Thu 26 Nov" />
            </div>
            <div className="wa-stack wa-gap-m">
              <div className="tm-answer">
                <p className="wa-caption-m tm-quiet">What went well today?</p>
                <p className="tm-answer-text">
                  Paired with Ana on the migration and it finally clicked.
                </p>
              </div>
              <div className="tm-answer">
                <p className="wa-caption-m tm-quiet">What didn't go as you'd hoped?</p>
                <p className="tm-answer-text">
                  Spent the afternoon in messages instead of the design doc.
                </p>
              </div>
              <div className="tm-answer">
                <p className="wa-caption-m tm-quiet">What will you do differently tomorrow?</p>
                <p className="tm-answer-text">Doc first, inbox after eleven.</p>
              </div>
              <Stone feel={4} />
            </div>
          </wa-card>
        </section>

        <p className="wa-body-m tm-quiet tm-center">Private by default. No teams, no sharing.</p>
      </main>
      <footer className="tm-landing-footer wa-cluster wa-gap-l wa-justify-content-center wa-caption-m">
        <span>Tidemark by Yehudar Development</span>
        <Link to={paths.signIn()}>Sign in</Link>
        <Link to={paths.support()}>Need to talk to someone?</Link>
      </footer>
    </div>
  );
}
