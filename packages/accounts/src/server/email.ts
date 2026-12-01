/**
 * Outgoing email via Resend's HTTP API (https://resend.com/docs/api-reference).
 *
 * Plain `fetch` rather than the SDK: one endpoint, no Node dependencies.
 * Without RESEND_API_KEY, emails are printed to the console, but only when the
 * app runs on a plain-http origin (local development). Anywhere else a
 * missing key is an error, so sign-in links and codes never end up in
 * production logs.
 */

export interface Email {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export class EmailNotConfiguredError extends Error {
  constructor() {
    super("Email is not configured: set the RESEND_API_KEY secret and EMAIL_FROM var");
    this.name = "EmailNotConfiguredError";
  }
}

const RESEND_ENDPOINT = "https://api.resend.com/emails";

/** The bindings `sendEmail` reads. */
export interface EmailBindings {
  /** Secret: Resend API key for sign-in emails. */
  RESEND_API_KEY?: string;
  /** Sender, e.g. "Sprint Diary <diary@example.com>" (a Resend-verified domain). */
  EMAIL_FROM?: string;
  /** Public origin; a plain-http one means local development. */
  BETTER_AUTH_URL?: string;
  /**
   * "1" keeps the last email per recipient in memory for the dev mailbox
   * (GET /api/auth/dev-mailbox), which end-to-end tests read. Only honoured
   * on a plain-http origin without RESEND_API_KEY.
   */
  DEV_MAILBOX?: string;
}

/** Local development only: the last email sent to each address. */
const devMailbox = new Map<string, Email>();

/** Whether the in-memory dev mailbox is on (never with a real origin). */
export function devMailboxEnabled(env: EmailBindings): boolean {
  return (
    env.DEV_MAILBOX === "1" && !env.RESEND_API_KEY && !!env.BETTER_AUTH_URL?.startsWith("http://")
  );
}

/** The last email sent to `to` while the dev mailbox is on. */
export function readDevMailbox(to: string): Email | undefined {
  return devMailbox.get(to.toLowerCase());
}

export async function sendEmail(env: EmailBindings, email: Email): Promise<void> {
  if (!env.RESEND_API_KEY) {
    if (env.BETTER_AUTH_URL?.startsWith("http://")) {
      if (devMailboxEnabled(env)) devMailbox.set(email.to.toLowerCase(), email);
      console.log(`[dev email] to=${email.to} subject="${email.subject}"\n${email.text}`);
      return;
    }
    throw new EmailNotConfiguredError();
  }
  if (!env.EMAIL_FROM) throw new EmailNotConfiguredError();

  const res = await fetch(RESEND_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      from: env.EMAIL_FROM,
      to: [email.to],
      subject: email.subject,
      html: email.html,
      text: email.text,
    }),
  });
  if (!res.ok) {
    // Resend's error body describes the problem (bad sender domain etc.)
    // without echoing the API key.
    throw new Error(`Resend rejected the email (${res.status}): ${await res.text()}`);
  }
}
