import { CONTACT_EMAIL } from "../../shared/site";
import type { BootData } from "../../shared/viewer";
import { BackLink, Layout } from "../components/Layout";

/** Last change to the text below. Update it with every edit to the terms. */
const UPDATED = "3 December 2026";

export function Terms({ boot }: { boot: BootData | null }) {
  return (
    <Layout boot={boot} className="dd-prose-page">
      <article className="dd-prose">
        <BackLink>Home</BackLink>
        <h1 className="dd-h1">Terms of service</h1>
        <p>Last updated {UPDATED}.</p>
        <p>
          These terms cover Desk Drawer (deskdrawer.work), the account at accounts.deskdrawer.work
          and the tools listed on the home page. By creating an account or using a tool you agree to
          them. What we keep about you, and why, is in the <a href="/privacy">Privacy</a> notice.
        </p>

        <h2>Who provides Desk Drawer?</h2>
        <p>
          Desk Drawer and its tools are made and run by Yehudar Development ("we", "us").
          {CONTACT_EMAIL ? (
            <>
              {" "}
              You can reach us at <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
            </>
          ) : null}
        </p>

        <h2>Your account</h2>
        <ul>
          <li>
            You sign in with your email address, or with Google if you choose. Keep access to that
            email or Google account to yourself: anyone who can read it can sign in as you.
          </li>
          <li>Give a real email address that you control, and one account per person.</li>
          <li>You are responsible for what is done with your account.</li>
          <li>
            Signing in with Google is optional. We use it only to confirm who you are; we don't read
            or change anything else in your Google account.
          </li>
        </ul>

        <h2>Your content</h2>
        <p>
          What you write in the tools (entries, diary notes, estimates, timesheets and the like)
          stays yours. You allow us to store it, show it back to you and, where a tool is shared, to
          the teammates you invite, and to process it as needed to run the tool. We don't use it for
          anything else, and we don't sell it.
        </p>
        <p>
          Content you add to a shared team space is visible to that team's members. Only share what
          you have the right to share.
        </p>

        <h2>Using the tools fairly</h2>
        <p>Don't use Desk Drawer to:</p>
        <ul>
          <li>break the law or infringe anyone's rights;</li>
          <li>harass, threaten or deceive other people;</li>
          <li>
            try to get into accounts or data that aren't yours, or probe, overload or disrupt the
            service;
          </li>
          <li>send spam, or automate sign-ups or sign-in emails.</li>
        </ul>
        <p>We may suspend or close an account that does.</p>

        <h2>Services from other companies</h2>
        <p>
          Some features rely on other companies, named in the Privacy notice. Their own terms apply
          to your use of them. In particular, Tidemark's optional AI coach sends your entries to
          Anthropic using an API key that you supply: Anthropic's terms apply to that use, and any
          charges for it are between you and Anthropic.
        </p>

        <h2>Price and changes to the tools</h2>
        <p>
          The tools are free to use today. We may change, add or remove features, or stop offering a
          tool. If we stop offering a tool we will give notice where we reasonably can, so that you
          can export your data first.
        </p>

        <h2>Ending your use</h2>
        <p>
          You can stop using Desk Drawer at any time, and delete a tool's data from that tool's
          settings.
          {CONTACT_EMAIL ? (
            <>
              {" "}
              To close your account, write to{" "}
              <a href={`mailto:${CONTACT_EMAIL}`}>{CONTACT_EMAIL}</a>.
            </>
          ) : null}{" "}
          We may close an account that breaks these terms.
        </p>

        <h2>No warranty</h2>
        <p>
          Desk Drawer is provided "as is" and "as available", without warranties of any kind. We
          work to keep it running and your data safe, but we can't promise it will always be
          available, error-free or that data will never be lost. Keep your own copy of anything you
          can't afford to lose; each tool has an export.
        </p>

        <h2>Limit of liability</h2>
        <p>
          To the extent the law allows, we are not liable for indirect, incidental or consequential
          losses, or for lost data, profits or business, arising from your use of Desk Drawer. Our
          total liability for any claim is limited to the amount you paid us in the twelve months
          before it, which for a free service is nothing. Nothing in these terms limits liability
          that the law does not allow to be limited.
        </p>

        <h2>Which law applies?</h2>
        <p>
          These terms are governed by the laws of the Commonwealth of Pennsylvania and the federal
          laws of the United States, without regard to conflict-of-law rules. Any dispute about them
          or about Desk Drawer will be heard in the state or federal courts located in Pennsylvania,
          and you and we agree to those courts' jurisdiction. If you are a consumer, this does not
          take away any protection that the law where you live gives you and that cannot be waived.
        </p>

        <h2>Changes to these terms</h2>
        <p>
          We may update these terms. The date at the top shows the latest version. If a change
          matters, we will say so on the home page or by email before it takes effect. Using Desk
          Drawer after that means you accept the new terms.
        </p>
      </article>
    </Layout>
  );
}
