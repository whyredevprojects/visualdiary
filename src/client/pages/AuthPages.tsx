import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { loginSchema, signupSchema } from "../../shared/schemas";
import { Button } from "../components/ui/Button";
import { ErrorNotice } from "../components/ui/Feedback";
import { TextField } from "../components/ui/Field";
import { authClient } from "../lib/auth-client";
import { keys, useMe } from "../lib/queries";
import { paths } from "../router";

/** Only allow same-site relative redirects after sign-in. */
function safeNext(next: string | null): string {
  return next?.startsWith("/") && !next.startsWith("//") ? next : "/";
}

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
    async done() {
      await queryClient.invalidateQueries({ queryKey: keys.me });
      navigate(next, { replace: true });
    },
  };
}

export function SignInPage() {
  const me = useMe();
  const { next, done } = useAuthSuccess();
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (me.data) return <Navigate to={next} replace />;

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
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

  return (
    <AuthShell title="Welcome back" subtitle="Sign in to your team's visual diary.">
      <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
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
      </form>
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
    const { error } = await authClient.signUp.email(parsed.data);
    setBusy(false);
    if (error) return setFormError(error.message ?? "Couldn't create your account");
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
        {formError ? <ErrorNotice error={new Error(formError)} /> : null}
        <Button type="submit" variant="primary" busy={busy}>
          Create account
        </Button>
      </form>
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
