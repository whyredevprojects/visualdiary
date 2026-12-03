/**
 * /continue?return_to=…: the handoff after any sign-in (design 3.4). Shows
 * "Returning you to Planning Poker…" while the browser goes through
 * /api/continue, which re-validates the destination and redirects. A new
 * account without a name is asked for one first, once.
 */
import type { App } from "@workspace/accounts/apps";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { continueUrl } from "../api";
import { AuthCard, AuthLayout, CardTitle } from "../components/layout";
import { Button, FieldMessage, TextField, ToolMark } from "../components/ui";
import { browser, useClient, useDocumentTitle, useSession } from "../hooks";
import { loginPath, resolveDestination } from "../lib/destination";

/** The mark holds, then lifts (4.5); the redirect follows the animation. */
export const HANDOFF_DELAY_MS = 760;
/** After this long, offer a button (design 3.4). */
export const SLOW_AFTER_MS = 3000;

const NAME_ASKED_KEY = "dd:name-asked";

function nameAsked(userId: string): boolean {
  try {
    return localStorage.getItem(NAME_ASKED_KEY) === userId;
  } catch {
    return false;
  }
}

function markNameAsked(userId: string): void {
  try {
    localStorage.setItem(NAME_ASKED_KEY, userId);
  } catch {
    // Storage blocked: the question may come back once more.
  }
}

export function ContinuePage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const destination = resolveDestination(params.get("return_to"));
  const app = destination.app;
  const session = useSession();
  const [nameDone, setNameDone] = useState(false);

  const user = session.state === "ready" ? session.value : null;
  const askName = !!user && !user.name.trim() && !nameAsked(user.id) && !nameDone;
  const signedOut = session.state === "ready" && session.value === null;
  // An unknown session (offline, server error) still goes on: /api/continue
  // decides, and sends anyone signed out back to the login page.
  const leaving = (session.state === "ready" && !!user && !askName) || session.state === "error";

  useEffect(() => {
    if (signedOut) navigate(loginPath({ returnTo: destination.url }), { replace: true });
  }, [signedOut, navigate, destination.url]);

  if (askName && user) {
    return (
      <NameQuestion
        onDone={() => {
          markNameAsked(user.id);
          setNameDone(true);
        }}
      />
    );
  }

  return <Handoff app={app} url={destination.url} leaving={leaving} />;
}

function Handoff({ app, url, leaving }: { app: App; url: string; leaving: boolean }) {
  const appName = app.name;
  const [slow, setSlow] = useState(false);
  useDocumentTitle(`Returning you to ${appName}`);

  useEffect(() => {
    const late = window.setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => window.clearTimeout(late);
  }, []);

  useEffect(() => {
    if (!leaving) return;
    const go = window.setTimeout(() => browser.replace(continueUrl(url)), HANDOFF_DELAY_MS);
    return () => window.clearTimeout(go);
  }, [leaving, url]);

  return (
    <AuthLayout>
      <div className="dd-handoff" data-slow={slow ? "" : undefined}>
        <div className="dd-handoff-stage" aria-hidden="true">
          <ToolMark app={app} />
          <span className="dd-lip" />
        </div>
        <div role="status">
          <h1 className="dd-handoff-text">
            Returning you to <strong>{appName}</strong>…
          </h1>
        </div>
        {slow ? (
          <div className="dd-stack dd-stack--tight">
            <p className="dd-small">Taking longer than usual.</p>
            <a className="dd-btn dd-btn--primary" href={continueUrl(url)}>
              Continue to {appName}
            </a>
          </div>
        ) : null}
      </div>
    </AuthLayout>
  );
}

function NameQuestion({ onDone }: { onDone: () => void }) {
  const client = useClient();
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  useDocumentTitle("What should we call you?");

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = name.trim();
    if (!value) return onDone();
    if (value.length > 80) return setError("Use at most 80 characters.");
    setBusy(true);
    setError(null);
    try {
      await client.updateName(value);
      onDone();
    } catch {
      setBusy(false);
      setError("Couldn't save your name. Try again, or skip for now.");
    }
  }

  return (
    <AuthLayout>
      <AuthCard labelledBy={titleId}>
        <div className="dd-card-head">
          <CardTitle id={titleId} ref={titleRef}>
            What should we call you?
          </CardTitle>
          <p className="dd-lede">Every tool shows this name. You can change it later.</p>
        </div>
        <form className="dd-stack" noValidate onSubmit={(e) => void onSubmit(e)}>
          <TextField
            label="Your name"
            name="name"
            autoComplete="name"
            maxLength={80}
            value={name}
            onChange={(e) => setName(e.currentTarget.value)}
          />
          <FieldMessage message={error} />
          <div className="dd-row">
            <Button type="submit" loading={busy} loadingLabel="Saving…">
              Continue
            </Button>
            <Button variant="plain" onClick={onDone}>
              Skip
            </Button>
          </div>
        </form>
      </AuthCard>
    </AuthLayout>
  );
}
