/** Transactional email content. Every interpolated value is HTML-escaped. */

import type { Email } from "./email";

/** How a product names itself (and the shared account) in emails. */
export interface Branding {
  /** e.g. "Sprint Diary". */
  productName: string;
  /**
   * The shared account's name, mentioned so people know the same sign-in
   * works in every product, e.g. "Desk Drawer" (SUITE_NAME in ../apps.ts).
   */
  accountName?: string;
  /** Button colour (white label), e.g. an app's `accentText`. Default: near-black. */
  accent?: string;
}

function accountNote(branding: Branding): string {
  return branding.accountName
    ? ` Your ${branding.accountName} account works in all of its apps.`
    : "";
}

/** Only a plain hex colour reaches the inline style. */
function safeAccent(accent: string | undefined): string {
  return accent && /^#[0-9a-fA-F]{6}$/.test(accent) ? accent : "#1a1a19";
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** The card every email sits in: the product's name, then `body` (already escaped HTML). */
function emailFrame(product: string, body: string): string {
  return `<!doctype html>
<html><body style="margin:0;background:#f7f6f3;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#0b0b0b">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#fcfcfb;border:1px solid #e1dfd9;border-radius:16px;padding:32px">
        <tr><td>
          <p style="margin:0 0 24px;font-weight:600">${escapeHtml(product)}</p>
          ${body}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

/** "123456" → "123 456": easier to read and copy by eye. */
function groupCode(code: string): string {
  return code.length === 6 ? `${code.slice(0, 3)} ${code.slice(3)}` : code;
}

/**
 * The sign-in email: one message carrying both a magic link and a 6-digit
 * code, so people can either click the link (on this device) or type the
 * code into the open sign-in page (handy when the email is on a phone).
 *
 * The code is deliberately not in the subject line, where it would show in
 * lock-screen notifications. No display name in the greeting either: a name
 * is whatever whoever first used the address typed, so it could carry
 * phishing text into a genuine email from our sender.
 *
 * `code` is null while the address is locked out of codes (too many wrong
 * guesses); the email then carries only the link.
 */
export function signInEmail(
  branding: Branding,
  to: string,
  url: string,
  code: string | null,
): Email {
  const product = branding.productName;
  const footnote = `The ${code ? "link and code expire" : "link expires"} in 15 minutes and ${code ? "work" : "works"} once. If you didn't ask for this, ignore this email.${accountNote(branding)}`;
  const safeProduct = escapeHtml(product);
  const safeUrl = escapeHtml(url);
  const intro = code
    ? `<p style="margin:0 0 16px;line-height:1.5;color:#52514e">Click the button below, or enter this code in ${safeProduct}:</p>
          <p style="margin:0 0 24px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:32px;font-weight:600;letter-spacing:4px">${escapeHtml(groupCode(code))}</p>`
    : `<p style="margin:0 0 24px;line-height:1.5;color:#52514e">Click the button below to sign in. (There's no code this time: too many wrong codes were entered for this address recently.)</p>`;
  const html = emailFrame(
    product,
    `<h1 style="margin:0 0 12px;font-size:20px">Sign in to ${safeProduct}</h1>
          ${intro}
          <p style="margin:0 0 24px"><a href="${safeUrl}" style="display:inline-block;background:${safeAccent(branding.accent)};color:#fcfcfb;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">Sign in</a></p>
          <p style="margin:0 0 8px;font-size:12px;color:#77756f">Or paste this link into your browser:<br><span style="word-break:break-all">${safeUrl}</span></p>
          <p style="margin:16px 0 0;font-size:12px;color:#77756f">${escapeHtml(footnote)}</p>`,
  );
  return {
    to,
    subject: `Sign in to ${product}`,
    html,
    text: code
      ? `Sign in to ${product}: click the link, or enter this code.\n\nLink: ${url}\nCode: ${code}\n\n${footnote}\n`
      : `Sign in to ${product}: click the link. (There's no code this time: too many wrong codes were entered for this address recently.)\n\nLink: ${url}\n\n${footnote}\n`,
  };
}

/**
 * Sent when a passkey is added to an account: the main defence against a
 * hijacked session quietly planting one. `passkeyName` comes from a fixed
 * vocabulary (deviceName, the AAGUID list), never from what a client typed.
 */
export function passkeyAddedEmail(
  branding: Branding,
  to: string,
  details: { passkeyName: string; accountUrl: string },
): Email {
  const account = branding.accountName ?? branding.productName;
  const { passkeyName, accountUrl } = details;
  const subject = `A passkey was added to your ${account} account`;
  const lead = `A passkey (“${passkeyName}”) was just added to your ${account} account. It can sign in without an email.`;
  const ifNot =
    "If this was you, there's nothing to do. If it wasn't, open your account, remove the passkey and sign out everywhere.";
  const safeUrl = escapeHtml(accountUrl);
  const html = emailFrame(
    branding.productName,
    `<h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(subject)}</h1>
          <p style="margin:0 0 16px;line-height:1.5;color:#52514e">${escapeHtml(lead)}</p>
          <p style="margin:0 0 24px;line-height:1.5;color:#52514e">${escapeHtml(ifNot)}</p>
          <p style="margin:0 0 24px"><a href="${safeUrl}" style="display:inline-block;background:${safeAccent(branding.accent)};color:#fcfcfb;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">Review your passkeys</a></p>
          <p style="margin:0;font-size:12px;color:#77756f">Or paste this link into your browser:<br><span style="word-break:break-all">${safeUrl}</span></p>`,
  );
  return {
    to,
    subject,
    html,
    text: `${lead}\n\n${ifNot}\n\nYour account: ${accountUrl}\n`,
  };
}

/**
 * Sent when a Google account is linked to an existing account (the account
 * page's "Connect", or a first Google sign-in whose verified address matches
 * the account): like a new passkey, a new way in the owner should hear about.
 * `googleEmail` is the address Google reported for that Google account.
 */
export function googleConnectedEmail(
  branding: Branding,
  to: string,
  details: { googleEmail: string | null; accountUrl: string },
): Email {
  const account = branding.accountName ?? branding.productName;
  const { googleEmail, accountUrl } = details;
  const subject = `Google sign-in was added to your ${account} account`;
  const lead = googleEmail
    ? `The Google account ${googleEmail} can now sign in to your ${account} account.`
    : `A Google account can now sign in to your ${account} account.`;
  const ifNot =
    "If this was you, there's nothing to do. If it wasn't, open your account, disconnect Google and sign out everywhere.";
  const safeUrl = escapeHtml(accountUrl);
  const html = emailFrame(
    branding.productName,
    `<h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(subject)}</h1>
          <p style="margin:0 0 16px;line-height:1.5;color:#52514e">${escapeHtml(lead)}</p>
          <p style="margin:0 0 24px;line-height:1.5;color:#52514e">${escapeHtml(ifNot)}</p>
          <p style="margin:0 0 24px"><a href="${safeUrl}" style="display:inline-block;background:${safeAccent(branding.accent)};color:#fcfcfb;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">Review your sign-in methods</a></p>
          <p style="margin:0;font-size:12px;color:#77756f">Or paste this link into your browser:<br><span style="word-break:break-all">${safeUrl}</span></p>`,
  );
  return {
    to,
    subject,
    html,
    text: `${lead}\n\n${ifNot}\n\nYour account: ${accountUrl}\n`,
  };
}
