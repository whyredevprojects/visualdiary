import { useQueryClient } from "@tanstack/react-query";
import { safeNext } from "@workspace/accounts/client";
import { type FormEvent, type ReactNode, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { z } from "zod";
import { Wordmark } from "../components/Shell";
import { useTurnstile } from "../hooks/useTurnstile";
import { authClient } from "../lib/auth-client";
import { keys, useMe } from "../lib/queries";
import { paths } from "../paths";

const PASSWORD_MIN = 10;
const PASSWORD_MAX = 200;
const email = z.email("Enter a valid email address").max(254);
const emailOnly = z.object({ email });
const loginSchema = z.object({
  email,
  password: z.string().min(1, "Enter your password").max(PASSWORD_MAX),
});
const newPassword = z
  .string()
  .min(PASSWORD_MIN, `Use at least ${PASSWORD_MIN} characters`)
  .max(PASSWORD_MAX);
const signupSchema = z.object({
  name: z.string().trim().min(1, "Tell us what to call you").max(80),
  email,
  password: newPassword,
});

function fieldErrors(issues: { path: PropertyKey[]; message: string }[]) {
  const errors: Record<string, string> = {};
  for (const issue of issues) errors[String(issue.path[0])] ??= issue.message;
  return errors;
}

/** Messages for the `?error=` codes better-auth appends to redirect URLs. */
const LINK_ERRORS: Record<string, string> = {
  INVALID_TOKEN: "That link is invalid or has already been used.",
  EXPIRED_TOKEN: "That link has expired.",
  ATTEMPTS_EXCEEDED: "That link has already been used.",
};
const linkError = (code: string | null) =>
  code ? (LINK_ERRORS[code] ?? "That link didn't work.") : null;

const SHARED_ACCOUNT = "Use your Yehudar Development account — the same one as Sprint Diary.";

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
    <div className="tm-auth">
      <header className="tm-auth-top">
        <Wordmark />
      </header>
      <main id="main" className="tm-auth-main">
        <div className="tm-auth-card wa-stack wa-gap-l">
          <h1 className="wa-heading-l">{title}</h1>
          {children}
        </div>
        {footer ? <div className="tm-auth-footer wa-body-s">{footer}</div> : null}
      </main>
    </div>
  );
}

function useAuthSuccess() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const raw = safeNext(params.get("next"));
  const next = raw === "/" ? paths.today() : raw;
  return {
    next,
    async done() {
      queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== keys.me[0] });
      await queryClient.invalidateQueries({ queryKey: keys.me });
      navigate(next, { replace: true });
    },
  };
}

function SentNotice({
  to,
  onResend,
  onBack,
}: {
  to: string;
  onResend: () => void;
  onBack: () => void;
}) {
  return (
    <div role="status" className="wa-stack wa-gap-m wa-align-items-center tm-sent-notice">
      <wa-icon name="envelope" variant="regular" className="tm-sent-icon"></wa-icon>
      <h2 className="wa-heading-m">Check your inbox</h2>
      <p className="wa-body-m tm-center">
        If <strong>{to}</strong> can sign in, a link is on its way. It works once and expires soon.
      </p>
      <div className="wa-cluster wa-gap-s wa-justify-content-center">
        <wa-button appearance="plain" variant="neutral" onClick={onResend}>
          Send it again
        </wa-button>
        <wa-button appearance="plain" variant="neutral" onClick={onBack}>
          Use a different email
        </wa-button>
      </div>
    </div>
  );
}

function formValue(form: HTMLFormElement | null, name: string): string {
  if (!form) return "";
  const value = new FormData(form).get(name);
  return typeof value === "string" ? value : "";
}

export function SignInPage() {
  const me = useMe();
  const { next, done } = useAuthSuccess();
  const [params] = useSearchParams();
  const justReset = params.get("reset") === "1";
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [badLink, setBadLink] = useState<string | null>(linkError(params.get("error")));
  const [busy, setBusy] = useState<"password" | "link" | null>(null);
  const [linkSentTo, setLinkSentTo] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const captcha = useTurnstile("magic-link");

  if (me.data) return <Navigate to={next} replace />;

  async function onPassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const parsed = loginSchema.safeParse({
      email: formValue(e.currentTarget, "email"),
      password: formValue(e.currentTarget, "password"),
    });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setFormError(null);
    setBusy("password");
    const { error } = await authClient.signIn.email(parsed.data);
    setBusy(null);
    if (error) {
      if (error.status === 401 || error.status === 400) {
        return setErrors({
          password: "That email and password don't match. Try again, or use a sign-in link.",
        });
      }
      return setFormError(error.message ?? "Couldn't sign you in. Try again.");
    }
    await done();
  }

  async function sendLink(address?: string) {
    const parsed = emailOnly.safeParse({ email: address ?? formValue(formRef.current, "email") });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error.issues));
    setErrors({});
    setFormError(null);
    setBusy("link");
    const { error } = await authClient.signIn.magicLink({
      email: parsed.data.email,
      callbackURL: next,
      newUserCallbackURL: paths.welcome(),
      errorCallbackURL: paths.signIn(next),
      fetchOptions: captcha.fetchOptions,
    });
    setBusy(null);
    captcha.reset();
    if (error) return setFormError(error.message ?? "Couldn't send the link. Try again.");
    setBadLink(null);
    setLinkSentTo(parsed.data.email);
  }

  return (
    <AuthShell
      title="Sign in"
      footer={
        <p>
          New to Tidemark? <Link to={paths.signUp(next)}>Create an account</Link>
        </p>
      }
    >
      <wa-callout variant="neutral" appearance="filled" size="s">
        <wa-icon slot="icon" name="circle-info"></wa-icon>
        {SHARED_ACCOUNT}
      </wa-callout>
      {linkSentTo ? (
        <SentNotice
          to={linkSentTo}
          onResend={() => void sendLink(linkSentTo)}
          onBack={() => setLinkSentTo(null)}
        />
      ) : (
        <form ref={formRef} onSubmit={onPassword} className="wa-stack wa-gap-m" noValidate>
          {justReset ? (
            <wa-callout variant="brand" appearance="filled" size="s" role="status">
              <wa-icon slot="icon" name="check"></wa-icon>
              Password updated. Sign in with your new password.
            </wa-callout>
          ) : null}
          {badLink ? (
            <wa-callout variant="neutral" appearance="filled" size="s" role="alert">
              <wa-icon slot="icon" name="envelope" variant="regular"></wa-icon>
              {badLink} Enter your email and we'll send a new one.
            </wa-callout>
          ) : null}
          <wa-input
            label="Email"
            name="email"
            type="email"
            autocomplete="email"
            required
            hint={errors.email ?? ""}
            className={errors.email ? "tm-invalid" : ""}
          ></wa-input>
          <wa-input
            label="Password"
            name="password"
            type="password"
            autocomplete="current-password"
            password-toggle
            hint={errors.password ?? ""}
            className={errors.password ? "tm-invalid" : ""}
          ></wa-input>
          {formError ? (
            <p className="wa-body-s" role="alert">
              {formError}
            </p>
          ) : null}
          <wa-button
            type="submit"
            variant="brand"
            size="l"
            loading={busy === "password"}
            className="tm-full"
          >
            Sign in
          </wa-button>
          <Link to={paths.forgotPassword()} className="wa-body-s tm-center">
            Forgot your password?
          </Link>
          <wa-divider>or</wa-divider>
          {captcha.widget}
          <wa-button
            appearance="outlined"
            variant="neutral"
            size="l"
            className="tm-full"
            loading={busy === "link"}
            disabled={captcha.blocking}
            onClick={() => void sendLink()}
          >
            <wa-icon slot="start" name="envelope" variant="regular"></wa-icon>
            Email me a sign-in link
          </wa-button>
        </form>
      )}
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
    const parsed = signupSchema.safeParse({
      name: formValue(e.currentTarget, "name"),
      email: formValue(e.currentTarget, "email"),
      password: formValue(e.currentTarget, "password"),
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
      return setFormError(signedUp.error.message ?? "Couldn't create your account. Try again.");
    }
    // Sign-up doesn't start a session (so it can't reveal whether an email
    // is taken); sign in with the same credentials.
    const signedIn = await authClient.signIn.email({
      email: parsed.data.email,
      password: parsed.data.password,
    });
    setBusy(false);
    if (signedIn.error) {
      return setFormError(
        signedIn.error.status === 429
          ? "Your account is ready, but there were too many attempts from your network just now. Wait a minute, then sign in."
          : "Couldn't sign you in. If you already have an account with this email, sign in instead or reset your password.",
      );
    }
    await done();
  }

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
        {SHARED_ACCOUNT} This account will also work in Sprint Diary.
      </wa-callout>
      <form onSubmit={onSubmit} className="wa-stack wa-gap-m" noValidate>
        <wa-input
          label="Your name"
          name="name"
          autocomplete="name"
          required
          hint={errors.name ?? ""}
          className={errors.name ? "tm-invalid" : ""}
        ></wa-input>
        <wa-input
          label="Email"
          name="email"
          type="email"
          autocomplete="email"
          required
          hint={errors.email ?? ""}
          className={errors.email ? "tm-invalid" : ""}
        ></wa-input>
        <wa-input
          label="Password"
          name="password"
          type="password"
          autocomplete="new-password"
          password-toggle
          required
          hint={errors.password ?? `At least ${PASSWORD_MIN} characters.`}
          className={errors.password ? "tm-invalid" : ""}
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
          className="tm-full"
          loading={busy}
          disabled={captcha.blocking}
        >
          Create account
        </wa-button>
      </form>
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
    const parsed = emailOnly.safeParse({ email: formValue(e.currentTarget, "email") });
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
    if (error) return setFormError(error.message ?? "Couldn't send the email. Try again.");
    setSentTo(parsed.data.email);
  }

  return (
    <AuthShell
      title="Reset your password"
      footer={
        <p>
          <Link to={paths.signIn()}>Back to sign in</Link>
        </p>
      }
    >
      {sentTo ? (
        <div role="status" className="wa-stack wa-gap-m wa-align-items-center tm-sent-notice">
          <wa-icon name="envelope" variant="regular" className="tm-sent-icon"></wa-icon>
          <h2 className="wa-heading-m">Check your inbox</h2>
          <p className="wa-body-m tm-center">
            If <strong>{sentTo}</strong> has an account, a reset link is on its way.
          </p>
          <wa-button appearance="plain" variant="neutral" onClick={() => setSentTo(null)}>
            Use a different email
          </wa-button>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="wa-stack wa-gap-m" noValidate>
          <p className="wa-body-m tm-quiet">We'll email you a link to choose a new password.</p>
          <wa-input
            label="Email"
            name="email"
            type="email"
            autocomplete="email"
            required
            hint={errors.email ?? ""}
            className={errors.email ? "tm-invalid" : ""}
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
            className="tm-full"
            loading={busy}
            disabled={captcha.blocking}
          >
            Send reset link
          </wa-button>
        </form>
      )}
    </AuthShell>
  );
}

/** Landing page of the reset email: /reset-password?token=… (or ?error=…). */
export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const token = params.get("token");
  const [error, setError] = useState<string | null>(linkError(params.get("error")));
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!token) return;
    const parsed = newPassword.safeParse(formValue(e.currentTarget, "password"));
    if (!parsed.success)
      return setFieldError(parsed.error.issues[0]?.message ?? "Check the password");
    if (formValue(e.currentTarget, "confirm") !== parsed.data) {
      return setFieldError("The passwords don't match");
    }
    setFieldError(null);
    setBusy(true);
    const result = await authClient.resetPassword({ newPassword: parsed.data, token });
    setBusy(false);
    if (result.error) return setError(result.error.message ?? "Couldn't reset your password.");
    navigate(`${paths.signIn()}?reset=1`, { replace: true });
  }

  return (
    <AuthShell title="Choose a new password">
      {!token || error ? (
        <div className="wa-stack wa-gap-m">
          <wa-callout variant="neutral" appearance="filled" size="s" role="alert">
            <wa-icon slot="icon" name="circle-info"></wa-icon>
            {error ?? "This page needs the link from your email."}
          </wa-callout>
          <Link to={paths.forgotPassword()}>Request a new link</Link>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="wa-stack wa-gap-m" noValidate>
          <p className="wa-body-m tm-quiet">You'll be signed out on your other devices.</p>
          <wa-input
            label="New password"
            name="password"
            type="password"
            autocomplete="new-password"
            password-toggle
            required
            hint={`At least ${PASSWORD_MIN} characters.`}
          ></wa-input>
          <wa-input
            label="Repeat it"
            name="confirm"
            type="password"
            autocomplete="new-password"
            required
            hint={fieldError ?? ""}
            className={fieldError ? "tm-invalid" : ""}
          ></wa-input>
          <wa-button type="submit" variant="brand" size="l" className="tm-full" loading={busy}>
            Save new password
          </wa-button>
        </form>
      )}
    </AuthShell>
  );
}

export { newPassword, PASSWORD_MIN };
