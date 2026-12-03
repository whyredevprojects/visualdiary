import { CONTACT_EMAIL } from "../../shared/site";
import { TOOLS } from "../../shared/tools";
import type { BootData } from "../../shared/viewer";
import { BackLink, Layout } from "../components/Layout";

export function Privacy({ boot }: { boot: BootData | null }) {
  return (
    <Layout boot={boot} className="dd-prose-page">
      <article className="dd-prose">
        <BackLink>Home</BackLink>
        <h1 className="dd-h1">Privacy</h1>
        <p>
          This page says what Desk Drawer and its tools keep about you, and why. It is short because
          we keep very little.
        </p>

        <h2>What do you store about me?</h2>
        <p>
          Your account: your email address, the name you give, and your sessions. A session records
          when you signed in and the browser and network address you signed in from, so that signing
          out can end it. While a sign-in is in progress we also keep the link and the code we
          emailed you until they are used or expire.
        </p>

        <h2>What does each tool store?</h2>
        <p>
          Each tool keeps its own data in its own database, separate from your account and from the
          other tools.
        </p>
        <ul>
          {TOOLS.map((tool) => (
            <li key={tool.id}>
              <a href={tool.origin}>{tool.name}</a>: {tool.stores}
            </li>
          ))}
        </ul>
        <p>This home page stores nothing about you on our side.</p>

        <h2>Do you use cookies?</h2>
        <p>
          One: the session cookie that keeps you signed in to Desk Drawer and its tools. There are
          no analytics, advertising or tracking cookies. This page also remembers your Appearance
          choice (System, Light or Dark) in your browser's own storage; it never leaves your device.
        </p>

        <h2>Who else is involved?</h2>
        <ul>
          <li>
            Cloudflare hosts every tool and their databases. On the sign-in page, Cloudflare
            Turnstile may check that a person is asking, without a puzzle.
          </li>
          <li>Resend delivers the sign-in emails. It sees your address and the email's text.</li>
          <li>
            Google, only if you choose Sign in with Google or connect it on your account page.
            Google tells us your Google account's ID, its email address, whether Google has verified
            that address, and your name. We keep the ID and the address so that Google can sign you
            in next time; we don't keep Google's access tokens or your photo, and we don't ask
            Google for anything else. Disconnecting Google on your account page deletes what we
            kept.
          </li>
        </ul>
        <p>Nothing is sold or shared with anyone else.</p>

        <h2>How do I delete my data?</h2>
        <p>
          Each tool has its own export and delete in its settings, and deleting there removes that
          tool's data about you.
          {CONTACT_EMAIL ? (
            <>
              {" "}
              To delete your account itself, write to{" "}
              <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
            </>
          ) : (
            " Deleting the account itself isn't self-service yet."
          )}
        </p>
      </article>
    </Layout>
  );
}
