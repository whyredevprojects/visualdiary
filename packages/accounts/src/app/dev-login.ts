/**
 * The local sign-in form apps serve at `/api/auth/dev-login` while the fake
 * accounts service is bound (solo dev servers, API tests, Playwright). It
 * signs in by email alone, so it must never exist in production:
 * `appAuthRoutes()` serves it only when the bound service says it is the fake.
 */

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export interface DevLoginPageOptions {
  /** Same-origin path to go to after signing in (already sanitised). */
  next: string;
  signup: boolean;
  error: string | null;
}

export function devLoginPage({ next, signup, error }: DevLoginPageOptions): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<!-- Apps send Referrer-Policy: no-referrer (Hono's secureHeaders), under
     which browsers post this form with Origin: null and sameOriginOnly
     refuses it. The document's own policy overrides the header. -->
<meta name="referrer" content="same-origin">
<title>Dev sign-in</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; max-width: 26rem; margin: 3rem auto; padding: 0 1rem; color: #1f1b16; background: #f6f1e7; }
  form { display: grid; gap: 0.75rem; background: #fffdf8; border: 1px solid #d9cfbc; border-radius: 12px; padding: 1.5rem; }
  label { display: grid; gap: 0.25rem; font-weight: 600; }
  input { font: inherit; padding: 0.5rem; border: 1px solid #857966; border-radius: 6px; }
  button { font: inherit; font-weight: 600; padding: 0.6rem; border: 0; border-radius: 6px; background: #1f1b16; color: #fffdf8; cursor: pointer; }
  .note { font-size: 0.875rem; color: #5a5247; margin: 0; }
  .error { color: #b3261e; margin: 0; }
</style>
</head>
<body>
<form method="post">
  <h1 style="margin:0;font-size:1.25rem">Dev sign-in</h1>
  <p class="note">Local fake accounts service: no email is sent and no password is checked.</p>
  ${error ? `<p class="error" role="alert">${escapeHtml(error)}</p>` : ""}
  <label>Email <input name="email" type="email" autocomplete="username" required autofocus></label>
  <label>Name (optional, for a new account) <input name="name" autocomplete="name" maxlength="80"></label>
  <input type="hidden" name="next" value="${escapeHtml(next)}">
  ${signup ? '<input type="hidden" name="mode" value="signup">' : ""}
  <button type="submit">Sign in</button>
</form>
</body>
</html>`;
}
