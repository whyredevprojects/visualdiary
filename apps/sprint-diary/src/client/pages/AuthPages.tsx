import { useQueryClient } from "@tanstack/react-query";
import { safeNext, signInCodeErrorMessage } from "@workspace/accounts/client";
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

/** Messages for the `?error=` codes better-auth appends to redirect URLs. */
const LINK_ERRORS: Record<string, string> = {
  // better-auth 1.7 uses this for unknown, expired and already-used links.
  INVALID_TOKEN: "That link is invalid, has expired or has already been used. Request a new one.",
};
const linkError = (code: string | null) =>
  code ? (LINK_ERRORS[code] ?? "That link didn't work. Request a new one.") : null;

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
    async done() {
      // Nothing cached for a previous session may leak into this one.
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
      await queryClient.invalidateQueries({ queryKey: keys.me });
      navigate(next, { replace: true });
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
    const { error } = await authClient.signIn.magicLink({
      email: to.email,
      ...(to.name ? { name: to.name } : {}),
      callbackURL: next,
      errorCallbackURL: paths.signIn(next === "/" ? undefined : next),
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
  const [params] = useSearchParams();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(linkError(params.get("error")));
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
