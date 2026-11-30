/** Transactional email content. Every interpolated value is HTML-escaped. */

import type { Email } from "./email";

/** How a product names itself (and the shared account) in emails. */
export interface Branding {
  /** e.g. "Sprint Diary". */
  productName: string;
  /**
   * The shared account's name, mentioned so people know the same sign-in
   * works in every product, e.g. "Yehudar Development".
   */
  accountName?: string;
}

function accountNote(branding: Branding): string {
  return branding.accountName
    ? ` Your ${branding.accountName} account works in all of its apps.`
    : "";
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function layout(
  productName: string,
  heading: string,
  body: string,
  action: { label: string; url: string },
  footnote: string,
): string {
  const url = escapeHtml(action.url);
  return `<!doctype html>
<html><body style="margin:0;background:#f7f6f3;font-family:system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#0b0b0b">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:32px 16px">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#fcfcfb;border:1px solid #e1dfd9;border-radius:16px;padding:32px">
        <tr><td>
          <p style="margin:0 0 24px;font-weight:600">${escapeHtml(productName)}</p>
          <h1 style="margin:0 0 12px;font-size:20px">${escapeHtml(heading)}</h1>
          <p style="margin:0 0 24px;line-height:1.5;color:#52514e">${body}</p>
          <p style="margin:0 0 24px"><a href="${url}" style="display:inline-block;background:#1a1a19;color:#fcfcfb;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:600">${escapeHtml(action.label)}</a></p>
          <p style="margin:0 0 8px;font-size:12px;color:#77756f">Or paste this link into your browser:<br><span style="word-break:break-all">${url}</span></p>
          <p style="margin:16px 0 0;font-size:12px;color:#77756f">${escapeHtml(footnote)}</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

/**
 * No display name in the greeting: a password account's name is whatever
 * whoever registered the address typed, so it could carry phishing text
 * into a genuine email from our sender.
 */
export function passwordResetEmail(branding: Branding, to: string, url: string): Email {
  const product = branding.productName;
  const footnote = `The link expires in 1 hour. If you didn't ask for this, you can ignore this email; your password stays the same.${accountNote(branding)}`;
  return {
    to,
    subject: `Reset your ${product} password`,
    html: layout(
      product,
      "Reset your password",
      "Someone (hopefully you) asked to reset the password for this account.",
      { label: "Choose a new password", url },
      footnote,
    ),
    text: `Reset your ${product} password here:\n${url}\n\n${footnote}\n`,
  };
}

export function magicLinkEmail(branding: Branding, to: string, url: string): Email {
  const product = branding.productName;
  const footnote = `The link expires in 15 minutes and works once. If you didn't ask for it, you can ignore this email.${accountNote(branding)}`;
  return {
    to,
    subject: `Your ${product} sign-in link`,
    html: layout(
      product,
      `Sign in to ${product}`,
      "Click the button below to sign in. No password needed.",
      { label: "Sign in", url },
      footnote,
    ),
    text: `Sign in to ${product}:\n${url}\n\n${footnote}\n`,
  };
}
