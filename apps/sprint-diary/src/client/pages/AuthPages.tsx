import { useQueryClient } from "@tanstack/react-query";
import { safeNext } from "@workspace/accounts/client";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { LIMITS } from "../../shared/domain";
import { loginSchema, signupSchema } from "../../shared/schemas";
import { Button } from "../components/ui/Button";
import { ErrorNotice } from "../components/ui/Feedback";
import { TextField } from "../components/ui/Field";
import { useTurnstile } from "../hooks/useTurnstile";
import { authClient } from "../lib/auth-client";
import { keys, useMe } from "../lib/queries";
import { paths } from "../router";

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  const errors: Record<string, string> = {};
  for (const issue of issues) errors[String(issue.path[0])] ??= issue.message;
  return errors;
}

const emailOnly = z.object({ email: loginSchema.shape.email });
const newPassword = z
  .string()
  .min(LIMITS.passwordMin, `Use at least ${LIMITS.passwordMin} characters`)
  .max(LIMITS.passwordMax);

/** Messages for the `?error=` codes better-auth appends to redirect URLs. */
const LINK_ERRORS: Record<string, string> = {
  INVALID_TOKEN: "That link is invalid or has already been used. Request a new one.",
  EXPIRED_TOKEN: "That link has expired. Request a new one.",
  ATTEMPTS_EXCEEDED: "That link has already been used. Request a new one.",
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

function SentNotice({ email, what, onBack }: { email: string; what: string; onBack: () => void }) {
  return (
    <div role="status" className="flex flex-col gap-3 text-center">
      <p className="text-sm">
        If <strong>{email}</strong> {what}, an email is on its way. Check your inbox (and spam).
      </p>
      <button type="button" onClick={onBack} className="text-sm text-ink-2 underline">
        Use a different email
      </button>
    </div>
  );
}

export function SignInPage() {
  const me = useMe();
  const { next, done } = useAuthSuccess();
  const [params] = useSearchParams();
  const justReset = params.get("reset") === "1";
  const [mode, setMode] = useState<"link" | "password">(justReset ? "password" : "link");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(linkError(params.get("error")));
  const [busy, setBusy] = useState(false);
  const [linkSentTo, setLinkSentTo] = useState<string | null>(null);
  const captcha = useTurnstile("magic-link");

  if (me.data) return <Navigate to={next} replace />;

  async function onPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const parsed = loginSchema.safeParse({
      email: form.get("email"),
      password: form.get("password"),
    });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setFormError(null);
    setBusy(true);
    const { error } = await authClient.signIn.email(parsed.data);
    setBusy(false);
    if (error) return setFormError(error.message ?? "Couldn't sign you in");
    await done();
  }

  async function onMagicLink(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = emailOnly.safeParse({ email: new FormData(e.currentTarget).get("email") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setFormError(null);
    setBusy(true);
    const { error } = await authClient.signIn.magicLink({
      email: parsed.data.email,
      callbackURL: next,
      errorCallbackURL: paths.signIn(next === "/" ? undefined : next),
      fetchOptions: captcha.fetchOptions,
    });
    setBusy(false);
    captcha.reset();
    if (error) return setFormError(error.message ?? "Couldn't send the link");
    setLinkSentTo(parsed.data.email);
  }

  const tab = (active: boolean) =>
    `flex-1 rounded-md px-3 py-1.5 text-sm font-medium ${active ? "bg-surface-1 text-ink shadow-sm" : "text-ink-2 hover:text-ink"}`;

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to your team's visual diary.">
      {linkSentTo ? (
        <SentNotice email={linkSentTo} what="can sign in" onBack={() => setLinkSentTo(null)} />
      ) : (
        <>
          {justReset ? (
            <p role="status" className="mb-4 rounded-lg bg-surface-2 px-3 py-2 text-sm">
              Password updated. Sign in with your new password.
            </p>
          ) : null}
          <div
            className="mb-5 flex rounded-lg bg-surface-2 p-1"
            role="tablist"
            aria-label="Sign-in method"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === "link"}
              className={tab(mode === "link")}
              onClick={() => setMode("link")}
            >
              Email link
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "password"}
              className={tab(mode === "password")}
              onClick={() => setMode("password")}
            >
              Password
            </button>
          </div>
          {mode === "link" ? (
            <form onSubmit={onMagicLink} className="flex flex-col gap-4" noValidate>
              <TextField
                label="Email"
                name="email"
                type="email"
                autoComplete="email"
                required
                error={errors.email}
                hint="We'll email you a one-time sign-in link. New here? This creates your account."
              />
              {captcha.widget}
              {formError ? <ErrorNotice error={new Error(formError)} /> : null}
              <Button type="submit" variant="primary" busy={busy} disabled={captcha.blocking}>
                Email me a link
              </Button>
            </form>
          ) : (
            <form onSubmit={onPassword} className="flex flex-col gap-4" noValidate>
              <TextField
                label="Email"
                name="email"
                type="email"
                autoComplete="email"
                required
                error={errors.email}
              />
              <TextField
                label="Password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                error={errors.password}
              />
              {formError ? <ErrorNotice error={new Error(formError)} /> : null}
              <Button type="submit" variant="primary" busy={busy}>
                Sign in
              </Button>
              <Link
                to={paths.forgotPassword()}
                className="text-center text-sm text-ink-2 underline"
              >
                Forgot your password?
              </Link>
            </form>
          )}
        </>
      )}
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
  const { next, done } = useAuthSuccess();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const captcha = useTurnstile("sign-up");

  if (me.data) return <Navigate to={next} replace />;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const parsed = signupSchema.safeParse({
      name: form.get("name"),
      email: form.get("email"),
      password: form.get("password"),
    });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setFormError(null);
    setBusy(true);
    const signedUp = await authClient.signUp.email({
      ...parsed.data,
      fetchOptions: captcha.fetchOptions,
    });
    captcha.reset();
    if (signedUp.error) {
      setBusy(false);
      return setFormError(signedUp.error.message ?? "Couldn't create your account");
    }
    // Sign-up deliberately doesn't start a session (so it can't reveal
    // whether an email is taken); sign in with the same credentials.
    const signedIn = await authClient.signIn.email({
      email: parsed.data.email,
      password: parsed.data.password,
    });
    setBusy(false);
    if (signedIn.error) {
      return setFormError(
        signedIn.error.status === 429
          ? "Your account is ready, but too many attempts came from your network just now. Wait a minute, then sign in."
          : "Couldn't sign you in. If you already have an account with this email, sign in instead or reset your password.",
      );
    }
    await done();
  }

  return (
    <AuthShell
      title="Create your account"
      subtitle="Log how your sprint is going, a box at a time."
    >
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
        <TextField label="Your name" name="name" autoComplete="name" required error={errors.name} />
        <TextField
          label="Work email"
          name="email"
          type="email"
          autoComplete="email"
          required
          error={errors.email}
        />
        <TextField
          label="Password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          hint="At least 10 characters."
          error={errors.password}
        />
        {captcha.widget}
        {formError ? <ErrorNotice error={new Error(formError)} /> : null}
        <Button type="submit" variant="primary" busy={busy} disabled={captcha.blocking}>
          Create account
        </Button>
      </form>
      <p className="mt-5 text-center text-sm text-ink-2">
        Rather not have a password?{" "}
        <Link
          to={paths.signIn(next === "/" ? undefined : next)}
          className="font-medium text-ink underline"
        >
          Sign in with an email link
        </Link>
      </p>
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const captcha = useTurnstile("password-reset");

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = emailOnly.safeParse({ email: new FormData(e.currentTarget).get("email") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setFormError(null);
    setBusy(true);
    const { error } = await authClient.requestPasswordReset({
      email: parsed.data.email,
      redirectTo: paths.resetPassword(),
      fetchOptions: captcha.fetchOptions,
    });
    setBusy(false);
    captcha.reset();
    if (error) return setFormError(error.message ?? "Couldn't send the email");
    setSentTo(parsed.data.email);
  }

  return (
    <AuthShell title="Reset your password" subtitle="We'll email you a link to choose a new one.">
      {sentTo ? (
        <SentNotice email={sentTo} what="has an account" onBack={() => setSentTo(null)} />
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <TextField
            label="Email"
            name="email"
            type="email"
            autoComplete="email"
            required
            error={errors.email}
          />
          {captcha.widget}
          {formError ? <ErrorNotice error={new Error(formError)} /> : null}
          <Button type="submit" variant="primary" busy={busy} disabled={captcha.blocking}>
            Send reset link
          </Button>
        </form>
      )}
      <p className="mt-5 text-center text-sm text-ink-2">
        <Link to={paths.signIn()} className="underline">
          Back to sign in
        </Link>
      </p>
    </AuthShell>
  );
}

/** Landing page of the reset email: /reset-password?token=… (or ?error=…). */
export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get("token");
  const [error, setError] = useState<string | null>(linkError(params.get("error")));
  const [fieldError, setFieldError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!token) return;
    const form = new FormData(e.currentTarget);
    const parsed = newPassword.safeParse(form.get("password"));
    if (!parsed.success) return setFieldError(parsed.error.issues[0]?.message);
    if (form.get("confirm") !== parsed.data) return setFieldError("The passwords don't match");
    setFieldError(undefined);
    setBusy(true);
    const result = await authClient.resetPassword({ newPassword: parsed.data, token });
    setBusy(false);
    if (result.error) return setError(result.error.message ?? "Couldn't reset your password");
    navigate(`${paths.signIn()}?reset=1`, { replace: true });
  }

  return (
    <AuthShell title="Choose a new password" subtitle="You'll be signed out on your other devices.">
      {!token || error ? (
        <div className="flex flex-col gap-4 text-center">
          <ErrorNotice error={new Error(error ?? "This page needs the link from your email.")} />
          <Link to={paths.forgotPassword()} className="text-sm font-medium underline">
            Request a new link
          </Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          <TextField
            label="New password"
            name="password"
            type="password"
            autoComplete="new-password"
            required
            hint="At least 10 characters."
          />
          <TextField
            label="Repeat it"
            name="confirm"
            type="password"
            autoComplete="new-password"
            required
            error={fieldError}
          />
          <Button type="submit" variant="primary" busy={busy}>
            Save new password
          </Button>
        </form>
      )}
    </AuthShell>
  );
}
