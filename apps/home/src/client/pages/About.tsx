import { CONTACT_EMAIL } from "../../shared/site";
import { TOOLS } from "../../shared/tools";
import type { BootData } from "../../shared/viewer";
import { BackLink, Layout } from "../components/Layout";
import { ToolChip } from "../components/ToolChip";

export function About({ boot }: { boot: BootData | null }) {
  return (
    <Layout boot={boot} className="dd-prose-page">
      <article className="dd-prose">
        <BackLink>Home</BackLink>
        <h1 className="dd-h1">About Desk Drawer</h1>
        <p>
          Desk Drawer is where a few small work tools are kept. Each one does one job: run a
          planning poker round, reflect on the day, make the working day count, keep a sprint diary.
          None of them is a system, and none needs the others.
        </p>
        <p>
          They share one thing: your account. Sign in once and every tool opens, with the same email
          address and no password.
        </p>

        <h2>The tools</h2>
        {TOOLS.map((tool) => (
          <section key={tool.id} className="dd-prose__tool" aria-label={tool.name}>
            <p>
              <ToolChip tool={tool} href={tool.origin} />
            </p>
            <p>{tool.about}</p>
          </section>
        ))}

        <h2>How the account works</h2>
        <ul>
          <li>There are no passwords. You enter your email address and get one email.</li>
          <li>
            The email has a sign-in link and a 6-digit code. Click the link, or type the code into
            the page you came from.
          </li>
          <li>Both expire after 15 minutes, and each works once.</li>
          <li>One sign-in opens every tool. Signing out signs you out of all of them.</li>
          <li>Each tool keeps its own data. One tool can't read another's.</li>
        </ul>

        <h2>Who makes it</h2>
        <p>
          Desk Drawer and its tools are made by Yehudar Development.
          {CONTACT_EMAIL ? (
            <>
              {" "}
              Write to <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
            </>
          ) : null}
        </p>
      </article>
    </Layout>
  );
}
