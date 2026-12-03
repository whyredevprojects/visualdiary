import type { BootData } from "../../shared/viewer";
import { ButtonLink, Layout } from "../components/Layout";
import { Tray } from "../components/Tray";

/**
 * `/` (design.md §2): signed-out, the pitch, the tray and "One key";
 * signed-in, your drawer.
 */
export function Home({ boot }: { boot: BootData | null }) {
  return (
    <Layout boot={boot} className="dd-home">
      {boot ? (
        <section className="dd-hero dd-hero--signed-in" aria-labelledby="dd-title">
          <h1 id="dd-title" className="dd-h1">
            Your drawer
          </h1>
          <p className="dd-hero__sub dd-small">{`Signed in as ${boot.viewer.email}`}</p>
        </section>
      ) : (
        <section className="dd-hero" aria-labelledby="dd-title">
          <h1 id="dd-title" className="dd-hero__title">
            Small tools for the working day.
          </h1>
          <p className="dd-hero__sub">Four of them so far. One account opens all of them.</p>
        </section>
      )}

      <section className="dd-tools" aria-labelledby="dd-tools-title">
        <h2 id="dd-tools-title" className="dd-visually-hidden">
          The tools
        </h2>
        <Tray />
      </section>

      {boot ? null : <KeyStrip />}
    </Layout>
  );
}

/** "One key": how the account works, in three lines, then the way in. */
function KeyStrip() {
  return (
    <section className="dd-key" aria-labelledby="dd-key-title">
      <h2 id="dd-key-title" className="dd-h2">
        One key
      </h2>
      <ul className="dd-key__list">
        <li>
          <wa-icon name="key"></wa-icon>
          <span>No passwords. We email you a link and a code.</span>
        </li>
        <li>
          <wa-icon name="arrow-right"></wa-icon>
          <span>One sign-in. Every tool opens.</span>
        </li>
        <li>
          <wa-icon name="box"></wa-icon>
          <span>Your data stays in each tool.</span>
        </li>
      </ul>
      <ButtonLink href="/login">Sign in or create an account</ButtonLink>
    </section>
  );
}
