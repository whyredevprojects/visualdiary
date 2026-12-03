/**
 * /continue?return_to=…: the handoff after any sign-in (design 3.4). Shows
 * "Returning you to Planning Poker…" while the browser goes through
 * /api/continue, which re-validates the destination and redirects. A new
 * account without a name is asked for one first, once. After an email or
 * Google sign-in (`&after=email`, `&after=google`; the Worker's Google
 * callback sends people here), an account without a passkey may be offered
 * one first, unless "Not now" was chosen here in the last 90 days.
 */
import type { App } from "@workspace/accounts/apps";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { continueUrl, type SessionUser } from "../api";
import { AuthCard, AuthLayout, CardTitle } from "../components/layout";
import { Button, FieldMessage, Icon, TextField, ToolMark } from "../components/ui";
import { browser, useClient, useDocumentTitle, useSession } from "../hooks";
import { loginPath, resolveDestination, signedInWith } from "../lib/destination";
import { addPasskeyProblem, type Problem } from "../lib/messages";
import { rememberMethod } from "../lib/methods";
import {
  addPasskey,
  dismissOffer,
  offerDismissed,
  PasskeyError,
  platformPasskeyAvailable,
} from "../lib/passkeys";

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
  const [askedName, setAskedName] = useState(false);

  const user = session.state === "ready" ? session.value : null;
  const after = signedInWith(params.get("after"));
  // A Google sign-in only shows it worked here: the login page left for Google.
  useEffect(() => {
    if (after === "google" && user) rememberMethod("google");
  }, [after, user]);
  const askName = !!user && !user.name.trim() && !nameAsked(user.id) && !nameDone;
  // Never stacked with the name question: a passkey waits for a later visit.
  const offer = usePasskeyOffer(after && !askName && !askedName ? user : null);
  const signedOut = session.state === "ready" && session.value === null;
  // An unknown session (offline, server error) still goes on: /api/continue
  // decides, and sends anyone signed out back to the login page.
  const leaving =
    (session.state === "ready" && !!user && !askName && offer.state === "skip") ||
    session.state === "error";

  useEffect(() => {
    if (signedOut) navigate(loginPath({ returnTo: destination.url }), { replace: true });
  }, [signedOut, navigate, destination.url]);

  if (askName && user) {
    return (
      <NameQuestion
        onDone={() => {
          markNameAsked(user.id);
          setAskedName(true);
          setNameDone(true);
        }}
      />
    );
  }

  if (offer.state === "show" && user) {
    return <PasskeyOffer user={user} onDone={offer.done} />;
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

type OfferState = "checking" | "show" | "skip";

/**
 * Whether to offer a passkey to `user` (null: don't). Only with the flag on,
 * on a device that can make one itself, for an account with none, and not
 * after "Not now" here in the last 90 days.
 */
function usePasskeyOffer(user: SessionUser | null): { state: OfferState; done(): void } {
  const client = useClient();
  const userId = user?.id ?? null;
  // The answer is per user: until it's in for this one, it's "checking".
  const [answer, setAnswer] = useState<{ userId: string; state: OfferState } | null>(null);
  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    void (async () => {
      let show = false;
      try {
        if (!offerDismissed(userId) && (await platformPasskeyAvailable())) {
          const config = await client.config(null);
          show = config.passkeys && (await client.passkeys()).passkeys.length === 0;
        }
      } catch {
        // Any doubt: just go on.
      }
      if (!cancelled) setAnswer({ userId, state: show ? "show" : "skip" });
    })();
    return () => {
      cancelled = true;
    };
  }, [client, userId]);
  const state: OfferState = !userId
    ? "skip"
    : answer?.userId === userId
      ? answer.state
      : "checking";
  return { state, done: () => userId && setAnswer({ userId, state: "skip" }) };
}

/** "Sign in faster next time?" (design 3.4, 6.6). */
function PasskeyOffer({ user, onDone }: { user: SessionUser; onDone: () => void }) {
  const client = useClient();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [added, setAdded] = useState(false);
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);
  useDocumentTitle("Sign in faster next time?");

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  async function add() {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    try {
      await addPasskey(client);
      setAdded(true);
      // Long enough to read "Passkey added.", then on to the app.
      window.setTimeout(onDone, 1200);
    } catch (error) {
      setBusy(false);
      const kind = error instanceof PasskeyError ? error.kind : "failed";
      // Already has one after all: nothing left to offer.
      if (kind === "exists") return onDone();
      setProblem(addPasskeyProblem(kind));
    }
  }

  function notNow() {
    dismissOffer(user.id);
    onDone();
  }

  return (
    <AuthLayout>
      <AuthCard labelledBy={titleId}>
        <div className="dd-card-head">
          <CardTitle id={titleId} ref={titleRef}>
            Sign in faster next time?
          </CardTitle>
          <p className="dd-lede">
            Add a passkey and skip the email. It uses your fingerprint, face or screen lock.
          </p>
        </div>
        {added ? (
          <p className="dd-confirm" role="status">
            <Icon name="circle-check" />
            Passkey added.
          </p>
        ) : (
          <div className="dd-stack dd-stack--tight">
            <div className="dd-stack dd-stack--tight">
              <Button
                full
                icon={<Icon name="key" />}
                loading={busy}
                loadingLabel="Waiting for your device…"
                onClick={() => void add()}
              >
                Add a passkey
              </Button>
              <Button variant="outlined" full onClick={notNow}>
                Not now
              </Button>
            </div>
            <p className="dd-small dd-note" role="status">
              {problem?.tone === "info" ? problem.message : null}
            </p>
            <FieldMessage message={problem?.tone === "danger" ? problem.message : null} />
          </div>
        )}
        <p className="dd-small">You can add or remove passkeys on your account page.</p>
      </AuthCard>
    </AuthLayout>
  );
}
