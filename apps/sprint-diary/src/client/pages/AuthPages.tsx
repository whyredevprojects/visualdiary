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
import { otpSchema, signupSchema } from "../../shared/schemas";
import { Button } from "../components/ui/Button";
import { ErrorNotice } from "../components/ui/Feedback";
import { TextField } from "../components/ui/Field";
import { type TurnstileState, useTurnstile } from "../hooks/useTurnstile";
import { authClient } from "../lib/auth-client";
import { keys, useMe } from "../lib/queries";
import { paths } from "../router";

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  const errors: Record<string, string> = {};
  for (const issue of issues) errors[String(issue.path[0])] ??= issue.message;
  return errors;
}

function AuthShell({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: ReactNode;
  children: ReactNode;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          <img src="/favicon.svg" alt="" className="size-10" />
          <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
          <p className="text-sm text-ink-2">{subtitle}</p>
        </div>
        <div className="rounded-2xl border border-line bg-surface-1 p-6 shadow-sm">{children}</div>
      </div>
    </main>
  );
}

function useAuthSuccess() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeNext(params.get("next"));
  return {
    next,
    /** After signing in: fresh caches, then `to` (default: the `next` param). */
    async done(to: string = next) {
      forgetPendingSignIn();
      // Nothing cached for a previous session may leak into this one.
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
      await queryClient.invalidateQueries({ queryKey: keys.me });
      navigate(to, { replace: true });
    },
  };
}

interface Recipient {
  email: string;
  /** Only sent from the sign-up page; names a new account. */
  name?: string | undefined;
}

/**
 * Asks better-auth to email a sign-in link and a 6-digit code (one email).
 * The same request signs in an existing account or creates a new one.
 */
function useSendSignInEmail(captcha: TurnstileState, next: string) {
  return async (to: Recipient) => {
    // The emailed link opens /auth/confirm, which can't carry these itself.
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
      : (error.message ?? "Couldn't send the email");
  };
}

/** Second step: the email is on its way; click the link or type the code. */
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
    const parsed = otpSchema.safeParse(value);
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? "Check the code");
    inFlight.current = true;
    setError(null);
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
    <div className="flex flex-col gap-4">
      <p role="status" className="text-sm">
        We sent a link and a 6-digit code to <strong>{to.email}</strong>. Click the link, or enter
        the code here.
      </p>
      <form
        onSubmit={(e: FormEvent<HTMLFormElement>) => {
          e.preventDefault();
          void verify(code);
        }}
        className="flex flex-col gap-4"
        noValidate
      >
        <TextField
          label="Code"
          name="code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]*"
          maxLength={6}
          required
          value={code}
          className="text-center font-mono text-lg tracking-[0.4em]"
          onChange={(e) => {
            const digits = e.currentTarget.value.replace(/\D/g, "").slice(0, 6);
            setCode(digits);
            // Pasting or autofilling all six digits signs in straight away.
            if (digits.length === 6) void verify(digits);
          }}
        />
        {error ? <ErrorNotice error={new Error(error)} /> : null}
        {resent ? (
          <p role="status" className="text-sm text-ink-2">
            A new code is on its way. Earlier codes no longer work.
          </p>
        ) : null}
        <Button type="submit" variant="primary" busy={busy}>
          Sign in
        </Button>
      </form>
      {captcha.widget}
      <div className="flex justify-center gap-4 text-sm text-ink-2">
        <button
          type="button"
          onClick={() => void resend()}
          disabled={resending || captcha.blocking}
          className="underline disabled:opacity-50"
        >
          Send a new code
        </button>
        <button type="button" onClick={onBack} className="underline">
          Use a different email
        </button>
      </div>
    </div>
  );
}

/** The whole passwordless flow; `withName` adds the sign-up page's name field. */
function EmailSignIn({ withName }: { withName: boolean }) {
  const { next, done } = useAuthSuccess();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<Recipient | null>(null);
  const captcha = useTurnstile(withName ? "sign-up" : "magic-link");
  const send = useSendSignInEmail(captcha, next);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const parsed = signupSchema.safeParse({
      email: form.get("email"),
      name: withName ? form.get("name") : undefined,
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
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      {withName ? (
        <TextField
          label="Your name"
          name="name"
          autoComplete="name"
          hint="Optional. Shown to your team; you can change it later."
          error={errors.name}
        />
      ) : null}
      <TextField
        label={withName ? "Work email" : "Email"}
        name="email"
        type="email"
        autoComplete="email"
        required
        error={errors.email}
        hint={
          withName
            ? undefined
            : "We'll email you a sign-in link and code. New here? This creates your account."
        }
      />
      {captcha.widget}
      {formError ? <ErrorNotice error={new Error(formError)} /> : null}
      <Button type="submit" variant="primary" busy={busy} disabled={captcha.blocking}>
        Email me a sign-in link
      </Button>
    </form>
  );
}

export function SignInPage() {
  const me = useMe();
  const { next } = useAuthSuccess();
  if (me.data) return <Navigate to={next} replace />;
  return (
    <AuthShell title="Welcome back" subtitle="Sign in to your team's visual diary.">
      <EmailSignIn withName={false} />
      <p className="mt-5 text-center text-sm text-ink-2">
        New here?{" "}
        <Link
          to={paths.signUp(next === "/" ? undefined : next)}
          className="font-medium text-ink underline"
        >
          Create an account
        </Link>
      </p>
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
    const form = new FormData(e.currentTarget);
    const email = signupSchema.shape.email.safeParse(form.get("email"));
    if (!email.success) return setError(email.error.issues[0]?.message ?? "Check the email");
    const code = otpSchema.safeParse(String(form.get("code") ?? "").replace(/\D/g, ""));
    if (!code.success) return setError(code.error.issues[0]?.message ?? "Check the code");
    setError(null);
    setBusy(true);
    const { error: failed } = await authClient.signIn.emailOtp({
      email: email.data,
      otp: code.data,
    });
    if (failed) {
      setBusy(false);
      return setError(signInCodeErrorMessage(failed));
    }
    onSignedIn();
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <TextField
        label="Email"
        name="email"
        type="email"
        autoComplete="email"
        defaultValue={defaultEmail}
        required
      />
      <TextField
        label="Code"
        name="code"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        required
        hint="The 6-digit code from the same email."
        className="text-center font-mono text-lg tracking-[0.4em]"
      />
      {error ? <ErrorNotice error={new Error(error)} /> : null}
      <Button type="submit" variant="primary" busy={busy}>
        Sign in with the code
      </Button>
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
  const after = pending?.next ?? "/";

  async function confirm() {
    if (!token || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const result = await confirmSignInLink(token, "Visual Diary");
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
      <AuthShell title="Check the account" subtitle={null}>
        <div className="flex flex-col gap-4">
          <p role="alert" className="text-sm">
            You're now signed in as <strong>{unexpected}</strong>. If that's not your account, sign
            out.
          </p>
          <Button variant="primary" busy={signingOut} onClick={() => void signOut()}>
            Sign out
          </Button>
          <Button onClick={() => void done(after)}>Continue as {unexpected}</Button>
        </div>
      </AuthShell>
    );
  }

  const showCode = !token || failure;
  return (
    <AuthShell
      title="Sign in to Visual Diary"
      subtitle={showCode && !failure ? "Enter the code from your sign-in email." : null}
    >
      {showCode ? (
        <div className="flex flex-col gap-4">
          {failure ? <ErrorNotice error={new Error(failure)} /> : null}
          <CodeEntry defaultEmail={pending?.email ?? ""} onSignedIn={() => void done(after)} />
          <Link to={paths.signIn()} className="text-center text-sm text-ink-2 underline">
            Email me a new link
          </Link>
        </div>
      ) : (
        <Button variant="primary" busy={busy} onClick={() => void confirm()} className="w-full">
          Sign in
        </Button>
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
      subtitle="Log how your sprint is going, a box at a time."
    >
      <EmailSignIn withName />
      <p className="mt-5 text-center text-sm text-ink-2">
        Already have an account?{" "}
        <Link
          to={paths.signIn(next === "/" ? undefined : next)}
          className="font-medium text-ink underline"
        >
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}
