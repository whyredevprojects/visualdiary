import { useQueryClient } from "@tanstack/react-query";
import {
  confirmSignInLink,
  forgetLinkToken,
  forgetPendingSignIn,
  readPendingSignIn,
  rememberPendingSignIn,
  safeNext,
  signInCodeErrorMessage,
  takeLinkToken,
} from "@workspace/accounts/client";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { Wordmark } from "../components/Shell";
import { type TurnstileState, useTurnstile } from "../hooks/useTurnstile";
import { authClient } from "../lib/auth-client";
import { keys, useMe } from "../lib/queries";
import { paths } from "../paths";

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address").max(254));
const signInSchema = z.object({
  email,
  name: z.string().trim().max(80, "Use at most 80 characters").optional(),
});
const codeSchema = z.string().regex(/^\d{6}$/, "Enter the 6-digit code from the email");

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  const errors: Record<string, string> = {};
  for (const issue of issues) errors[String(issue.path[0])] ??= issue.message;
  return errors;
}

const SHARED_ACCOUNT =
  "Use your Yehudar Development account — the same one as Sprint Diary and Tidemark.";

export function AuthShell({
  title,
  children,
  footer,
}: {
  title: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    <div className="sg-auth">
      <header className="sg-auth-top">
        <Wordmark />
      </header>
      <main id="main" className="sg-auth-main">
        <div className="sg-auth-card wa-stack wa-gap-l">
          <h1 className="wa-heading-l">{title}</h1>
          {children}
        </div>
        {footer ? <div className="sg-auth-footer wa-body-s">{footer}</div> : null}
      </main>
    </div>
  );
}

function useAuthSuccess() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const raw = safeNext(params.get("next"));
  const next = raw === "/" ? paths.now() : raw;
  return {
    next,
    /** After signing in: fresh caches, then `to` (default: the `next` param). */
    async done(to: string = next) {
      forgetPendingSignIn();
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
      await queryClient.invalidateQueries({ queryKey: keys.me });
      // New accounts land on /welcome via RequireAuth's onboarding check.
      navigate(to, { replace: true });
    },
  };
}

function formValue(form: HTMLFormElement | null, name: string): string {
  if (!form) return "";
  const value = new FormData(form).get(name);
  return typeof value === "string" ? value : "";
}

interface Recipient {
  email: string;
  /** Only sent from the sign-up page; names a new account. */
  name?: string | undefined;
}

/** Second step: the email is on its way; click its link or type its code. */
function CodeStep({
  to,
  captcha,
  onResend,
  onBack,
  onSignedIn,
}: {
  to: Recipient;
  captcha: TurnstileState;
  onResend: () => Promise<string | null>;
  onBack: () => void;
  onSignedIn: () => Promise<void>;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  // A ref, not just state: auto-submit and Enter can fire in the same tick,
  // before a state update would be visible, and each try costs an attempt.
  const inFlight = useRef(false);

  async function verify(value: string) {
    if (inFlight.current) return;
    const parsed = codeSchema.safeParse(value);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Check the code.");
    inFlight.current = true;
    setError(null);
    setResent(false);
    setBusy(true);
    const { error: failed } = await authClient.signIn.emailOtp({
      email: to.email,
      otp: parsed.data,
      ...(to.name ? { name: to.name } : {}),
    });
    if (failed) {
      inFlight.current = false;
      setBusy(false);
      return setError(signInCodeErrorMessage(failed));
    }
    await onSignedIn();
  }

  async function resend() {
    if (resending) return;
    setError(null);
    setResent(false);
    setResending(true);
    const failed = await onResend();
    setResending(false);
    if (failed) return setError(failed);
    setCode("");
    setResent(true);
  }

  return (
    <div className="wa-stack wa-gap-m">
      <div role="status" className="wa-stack wa-gap-s wa-align-items-center">
        <wa-icon name="envelope" variant="regular" className="sg-sent-icon"></wa-icon>
        <h2 className="wa-heading-m">Check your inbox</h2>
        <p className="wa-body-m sg-center">
          We sent a link and a 6-digit code to <strong>{to.email}</strong>. Click the link, or enter
          the code here.
        </p>
      </div>
      <form
        className="wa-stack wa-gap-m"
        noValidate
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          void verify(code);
        }}
      >
        <wa-input
          label="Code"
          name="code"
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength={6}
          required
          value={code}
          hint="It expires in 15 minutes."
          className={`sg-code-input${error ? " sg-invalid" : ""}`}
          onInput={(e) => {
            const input = e.target as HTMLInputElement;
            const digits = (input.value ?? "").replace(/\D/g, "").slice(0, 6);
            if (digits !== input.value) input.value = digits;
            setCode(digits);
            // Pasting or autofilling all six digits signs in straight away.
            if (digits.length === 6) void verify(digits);
          }}
        ></wa-input>
        {/* Always mounted, so screen readers announce each new error. */}
        <p className="wa-body-s" role="alert">
          {error}
        </p>
        {resent ? (
          <p className="wa-body-s" role="status">
            A new code is on its way. Earlier codes no longer work.
          </p>
        ) : null}
        <wa-button type="submit" variant="brand" size="l" className="sg-full" loading={busy}>
          Sign in
        </wa-button>
      </form>
      {captcha.widget}
      <div className="wa-cluster wa-gap-s wa-justify-content-center">
        <wa-button
          appearance="plain"
          variant="neutral"
          loading={resending}
          disabled={resending || captcha.blocking}
          onClick={() => void resend()}
        >
          Send a new code
        </wa-button>
        <wa-button appearance="plain" variant="neutral" onClick={onBack}>
          Use a different email
        </wa-button>
      </div>
    </div>
  );
}

/**
 * The passwordless flow shared by sign-in and sign-up: email (and, on
 * sign-up, a name) → one email with a link and a code → either signs in.
 * The same request signs in an existing account or creates a new one.
 */
function EmailSignIn({ withName }: { withName: boolean }) {
  const { next, done } = useAuthSuccess();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<Recipient | null>(null);
  const captcha = useTurnstile(withName ? "sign-up" : "magic-link");

  async function send(to: Recipient): Promise<string | null> {
    // The emailed link opens /auth/confirm, which can't carry these itself.
    // (New accounts reach /welcome via RequireAuth's onboarding check.)
    rememberPendingSignIn({ email: to.email, next });
    const { error } = await authClient.signIn.magicLink({
      email: to.email,
      ...(to.name ? { name: to.name } : {}),
      fetchOptions: captcha.fetchOptions,
    });
    captcha.reset();
    if (!error) return null;
    return error.status === 429
      ? "Too many attempts from your network; wait a minute."
      : (error.message ?? "Couldn't send the email. Try again.");
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = signInSchema.safeParse({
      email: formValue(e.currentTarget, "email"),
      name: withName ? formValue(e.currentTarget, "name") : undefined,
    });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setFormError(null);
    setBusy(true);
    const to = { email: parsed.data.email, name: parsed.data.name || undefined };
    const failed = await send(to);
    setBusy(false);
    if (failed) return setFormError(failed);
    setSentTo(to);
  }

  if (sentTo) {
    return (
      <CodeStep
        to={sentTo}
        captcha={captcha}
        onResend={() => send(sentTo)}
        onBack={() => setSentTo(null)}
        onSignedIn={done}
      />
    );
  }

  return (
    <form onSubmit={onSubmit} className="wa-stack wa-gap-m" noValidate>
      {withName ? (
        <wa-input
          label="Your name"
          name="name"
          autocomplete="name"
          hint={errors.name ?? "Optional. What Sandglass should call you."}
          className={errors.name ? "sg-invalid" : ""}
        ></wa-input>
      ) : null}
      <wa-input
        label="Email"
        name="email"
        type="email"
        autocomplete="email"
        required
        hint={errors.email ?? "We'll email you a sign-in link and a code."}
        className={errors.email ? "sg-invalid" : ""}
      ></wa-input>
      {captcha.widget}
      {formError ? (
        <p className="wa-body-s" role="alert">
          {formError}
        </p>
      ) : null}
      <wa-button
        type="submit"
        variant="brand"
        size="l"
        className="sg-full"
        loading={busy}
        disabled={captcha.blocking}
      >
        <wa-icon slot="start" name="envelope" variant="regular"></wa-icon>
        Email me a sign-in link
      </wa-button>
    </form>
  );
}

export function SignInPage() {
  const me = useMe();
  const { next } = useAuthSuccess();
  if (me.data) return <Navigate to={next} replace />;
  return (
    <AuthShell
      title="Sign in"
      footer={
        <p>
          New to Sandglass? <Link to={paths.signUp(next)}>Create an account</Link>
        </p>
      }
    >
      <wa-callout variant="neutral" appearance="filled" size="s">
        <wa-icon slot="icon" name="circle-info"></wa-icon>
        {SHARED_ACCOUNT} No password needed.
      </wa-callout>
      <EmailSignIn withName={false} />
    </AuthShell>
  );
}

/** Sign in with an already-emailed code (the confirm page's fallback). */
function CodeEntry({ defaultEmail, onSignedIn }: { defaultEmail: string; onSignedIn: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const address = email.safeParse(formValue(e.currentTarget, "email"));
    if (!address.success) return setError(address.error.issues[0]?.message ?? "Check the email.");
    const code = codeSchema.safeParse(formValue(e.currentTarget, "code").replace(/\D/g, ""));
    if (!code.success) return setError(code.error.issues[0]?.message ?? "Check the code.");
    setError(null);
    setBusy(true);
    const { error: failed } = await authClient.signIn.emailOtp({
      email: address.data,
      otp: code.data,
    });
    if (failed) {
      setBusy(false);
      return setError(signInCodeErrorMessage(failed));
    }
    onSignedIn();
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="wa-stack wa-gap-m" noValidate>
      <wa-input
        label="Email"
        name="email"
        type="email"
        autocomplete="email"
        value={defaultEmail}
        required
      ></wa-input>
      <wa-input
        label="Code"
        name="code"
        inputmode="numeric"
        autocomplete="one-time-code"
        maxlength={6}
        required
        hint="The 6-digit code from the same email."
        className={`sg-code-input${error ? " sg-invalid" : ""}`}
      ></wa-input>
      <p className="wa-body-s" role="alert">
        {error}
      </p>
      <wa-button type="submit" variant="brand" size="l" className="sg-full" loading={busy}>
        Sign in with the code
      </wa-button>
    </form>
  );
}

/**
 * Where the emailed link lands: /auth/confirm#token=…. Loading the page
 * changes nothing (link scanners open links); the token is only used when
 * the person presses "Sign in".
 */
export function ConfirmLinkPage() {
  const { done } = useAuthSuccess();
  // Read once: strips the fragment from the address bar and makes no request.
  const [token] = useState(() => takeLinkToken());
  const [pending] = useState(() => readPendingSignIn());
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The account the link signed in, when it isn't the one this browser asked
  // for: someone may have sent their own link to sign us into their account.
  const [unexpected, setUnexpected] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const inFlight = useRef(false);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const after = pending && pending.next !== "/" ? pending.next : paths.now();

  async function confirm() {
    if (!token || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const result = await confirmSignInLink(token, "Sandglass");
    forgetLinkToken();
    if (result.ok) {
      if (pending && result.email && result.email !== pending.email) {
        forgetPendingSignIn();
        await queryClient.invalidateQueries({ queryKey: keys.me });
        setBusy(false);
        return setUnexpected(result.email);
      }
      return done(after);
    }
    inFlight.current = false;
    setBusy(false);
    setFailure(result.message);
  }

  async function signOut() {
    setSigningOut(true);
    await authClient.signOut();
    queryClient.clear();
    navigate(paths.signIn(), { replace: true });
  }

  if (unexpected) {
    return (
      <AuthShell title="Check the account">
        <p className="wa-body-m" role="alert">
          You're now signed in as <strong>{unexpected}</strong>. If that's not your account, sign
          out.
        </p>
        <wa-button
          variant="brand"
          size="l"
          className="sg-full"
          loading={signingOut}
          onClick={() => void signOut()}
        >
          Sign out
        </wa-button>
        <wa-button appearance="outlined" variant="neutral" onClick={() => void done(after)}>
          Continue as {unexpected}
        </wa-button>
      </AuthShell>
    );
  }

  const showCode = !token || failure;
  return (
    <AuthShell
      title="Sign in to Sandglass"
      footer={
        showCode ? (
          <p>
            <Link to={paths.signIn()}>Email me a new link</Link>
          </p>
        ) : null
      }
    >
      {showCode ? (
        <>
          <wa-callout variant="neutral" appearance="filled" size="s" role="status">
            <wa-icon slot="icon" name="envelope" variant="regular"></wa-icon>
            {failure ?? "Enter the code from your sign-in email."}
          </wa-callout>
          <CodeEntry defaultEmail={pending?.email ?? ""} onSignedIn={() => void done(after)} />
        </>
      ) : (
        <wa-button
          variant="brand"
          size="l"
          className="sg-full"
          loading={busy}
          onClick={() => void confirm()}
        >
          Sign in
        </wa-button>
      )}
    </AuthShell>
  );
}

export function SignUpPage() {
  const me = useMe();
  const { next } = useAuthSuccess();
  if (me.data) return <Navigate to={next} replace />;
  return (
    <AuthShell
      title="Create your account"
      footer={
        <p>
          Already have an account? <Link to={paths.signIn(next)}>Sign in</Link>
        </p>
      }
    >
      <wa-callout variant="neutral" appearance="filled" size="s">
        <wa-icon slot="icon" name="circle-info"></wa-icon>
        {SHARED_ACCOUNT} This account also works in Sprint Diary and Tidemark.
      </wa-callout>
      <EmailSignIn withName />
    </AuthShell>
  );
}
