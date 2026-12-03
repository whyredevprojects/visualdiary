/**
 * /login?return_to=…[&mode=signup]: the one sign-in page (design 3.1, 3.2).
 * State 1 asks for the address; state 2 ("Check your inbox") takes the
 * 6-digit code, offers a resend, and notices a link confirmed elsewhere.
 */
import { SUITE_NAME } from "@workspace/accounts/apps";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import type { PublicConfig } from "../api";
import { AuthCard, AuthLayout, CardTitle } from "../components/layout";
import {
  Button,
  CodeInput,
  FieldMessage,
  Icon,
  Notice,
  OrDivider,
  Tag,
  TextField,
  ToolChip,
} from "../components/ui";
import {
  browser,
  prefersAutofocus,
  useClient,
  useConfig,
  useDocumentTitle,
  useFocusOnChange,
  useNow,
} from "../hooks";
import {
  cleanCode,
  forgetPending,
  handoffPath,
  hasToolContext,
  lastEmail,
  localNext,
  normaliseEmail,
  readPending,
  rememberEmail,
  rememberPending,
  resolveDestination,
  secondsLeft,
} from "../lib/destination";
import {
  codeProblem,
  loginErrorNotice,
  type Problem,
  passkeySignInProblem,
  sendEmailProblem,
  startGoogleProblem,
} from "../lib/messages";
import { lastMethod, rememberMethod } from "../lib/methods";
import {
  autofillAvailable,
  cancelPasskeyCeremony,
  PasskeyError,
  passkeysSupported,
  signalUnknownPasskey,
  signInWithPasskey,
} from "../lib/passkeys";
import { useTurnstile } from "../useTurnstile";

/** Seconds between sends (design 3.2). */
export const RESEND_COOLDOWN_MS = 30_000;
/** How often the inbox state checks whether a link was used in another tab. */
const SESSION_POLL_MS = 5_000;

const NOTICES: Record<string, string> = {
  "session-ended": "Your session ended. Sign in to carry on.",
};

interface Sent {
  email: string;
  name: string | undefined;
}

export function LoginPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const client = useClient();
  const returnToParam = params.get("return_to");
  const destination = resolveDestination(returnToParam);
  const next = localNext(params.get("next"));
  const signup = params.get("mode") === "signup";
  const config = useConfig(returnToParam);
  const [sent, setSent] = useState<Sent | null>(null);
  const titleRef = useFocusOnChange<HTMLHeadingElement>(sent ? "sent" : "email");
  const titleId = useId();

  const toolContext = hasToolContext(destination);
  const app = destination.app;
  useDocumentTitle(sent ? "Check your inbox" : signup ? "Create your account" : "Sign in");

  /**
   * Signed in: on to the handoff (or the local page that sent us here).
   * After an email sign-in the handoff may offer a passkey (design 3.4).
   * (A Google sign-in reaches the handoff from the Worker's callback.)
   */
  function finish(how: "email" | "passkey" | "session" = "session") {
    forgetPending();
    if (next) navigate(next, { replace: true });
    else
      navigate(handoffPath(destination.url, how === "email" ? { after: "email" } : {}), {
        replace: true,
      });
  }

  // Already signed in? Then there is nothing to do here (design 2, routes).
  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on arrival.
  useEffect(() => {
    let cancelled = false;
    client.session().then(
      (user) => {
        if (user && !cancelled) finish();
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const errorCode = params.get("error");
  const errorNotice = loginErrorNotice(errorCode);
  // A cancelled Google sign-in is a quiet note under the Google button
  // (design 3.5); every other outcome is the notice strip.
  const googleOn = config.state === "ready" && config.value.google;
  const googleCancelled = googleOn && errorCode === "access_denied" ? errorNotice : null;
  const notice = NOTICES[params.get("notice") ?? ""];
  const cookiesBlocked = typeof navigator !== "undefined" && navigator.cookieEnabled === false;

  const siteKey = config.state === "ready" ? config.value.turnstileSiteKey : undefined;
  const captcha = useTurnstile(siteKey, "sign-in");

  async function send(to: Sent): Promise<Problem | null> {
    rememberPending({ email: to.email, returnTo: destination.url });
    try {
      await client.sendSignInEmail({
        email: to.email,
        name: to.name,
        returnTo: destination.url,
        turnstileToken: captcha.token,
      });
      rememberEmail(to.email);
      return null;
    } catch (error) {
      return sendEmailProblem(error);
    } finally {
      captcha.reset();
    }
  }

  return (
    <AuthLayout
      notice={
        <>
          {cookiesBlocked ? (
            <Notice tone="danger">
              Sign-in needs cookies. Allow them for deskdrawer.work and reload.
            </Notice>
          ) : null}
          {notice ? <Notice>{notice}</Notice> : null}
          {errorNotice && !sent && !googleCancelled ? (
            <Notice tone={errorNotice.tone}>{errorNotice.message}</Notice>
          ) : null}
        </>
      }
      below={
        toolContext ? (
          <a className="dd-back" href={destination.url}>
            <Icon name="arrow-left" />
            Back to {app.name}
          </a>
        ) : null
      }
    >
      <AuthCard labelledBy={titleId}>
        {sent ? (
          <CodeStep
            key={sent.email}
            sent={sent}
            titleId={titleId}
            titleRef={titleRef}
            toolChip={toolContext ? <ToolChip app={app} /> : null}
            captcha={captcha}
            onResend={() => send(sent)}
            onChange={() => setSent(null)}
            onSignedIn={() => finish("email")}
          />
        ) : (
          <EmailStep
            titleId={titleId}
            titleRef={titleRef}
            toolChip={toolContext ? <ToolChip app={app} /> : null}
            appName={toolContext ? app.name : null}
            signup={signup}
            config={config.state === "ready" ? config.value : null}
            configFailed={config.state === "error"}
            onRetryConfig={config.retry}
            captcha={captcha}
            returnTo={destination.url}
            defaultEmail={readPending()?.email ?? lastEmail()}
            googleNote={googleCancelled}
            onPasskeySignedIn={() => finish("passkey")}
            onSend={async (to) => {
              const problem = await send(to);
              if (!problem) setSent(to);
              return problem;
            }}
          />
        )}
      </AuthCard>
    </AuthLayout>
  );
}

/** Failures after which autofill isn't offered again on this visit. */
const STOP_AUTOFILL = new Set(["aborted", "unsupported", "offline", "rate_limited"]);

function EmailStep({
  titleId,
  titleRef,
  toolChip,
  appName,
  signup,
  config,
  configFailed,
  onRetryConfig,
  captcha,
  returnTo,
  defaultEmail,
  googleNote,
  onSend,
  onPasskeySignedIn,
}: {
  titleId: string;
  titleRef: React.Ref<HTMLHeadingElement>;
  toolChip: React.ReactNode;
  appName: string | null;
  signup: boolean;
  config: PublicConfig | null;
  configFailed: boolean;
  onRetryConfig: () => void;
  captcha: ReturnType<typeof useTurnstile>;
  returnTo: string;
  defaultEmail: string;
  /** Said under the Google button (a cancelled Google sign-in). */
  googleNote: Problem | null;
  onSend: (to: Sent) => Promise<Problem | null>;
  onPasskeySignedIn: () => void;
}) {
  const client = useClient();
  const [email, setEmail] = useState(defaultEmail);
  const [name, setName] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleProblem, setGoogleProblem] = useState<Problem | null>(null);
  // The note from the last round trip (config arrives after the first render).
  const googleShown = googleProblem ?? (googleBusy ? null : googleNote);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [passkeyProblem, setPasskeyProblem] = useState<Problem | null>(null);
  const inFlight = useRef(false);
  /** Bumped to drop the autofill request in flight (a newer one, or leaving). */
  const autofillRun = useRef(0);
  const last = lastMethod();

  const showGoogle = config?.google === true;
  const showPasskey = config?.passkeys === true && passkeysSupported();

  function passkeyFailed(error: unknown, autofill: boolean): void {
    const kind = error instanceof PasskeyError ? error.kind : "failed";
    if (error instanceof PasskeyError && error.unknown) {
      void signalUnknownPasskey(error.unknown.rpId, error.unknown.credentialId);
    }
    // An autofill request that simply ends (the field lost focus, the list
    // was dismissed) isn't news; only a failed attempt is.
    if (autofill && (kind === "cancelled" || kind === "unsupported")) return;
    const problem = passkeySignInProblem(kind);
    if (problem) setPasskeyProblem(problem);
  }

  function passkeySignedIn(): void {
    rememberMethod("passkey");
    onPasskeySignedIn();
  }

  /**
   * Passkey autofill (conditional mediation): the browser offers passkeys in
   * the email field's suggestions; picking one signs in. Restarted after
   * every attempt, since a request answers once.
   */
  function startAutofill(): void {
    const run = ++autofillRun.current;
    const current = () => run === autofillRun.current;
    void (async () => {
      if (!(await autofillAvailable()) || !current()) return;
      try {
        await signInWithPasskey(client, { autofill: true, current });
        passkeySignedIn();
      } catch (error) {
        if (!current()) return;
        const kind = error instanceof PasskeyError ? error.kind : "failed";
        passkeyFailed(error, true);
        // A request answers once, so offer passkeys again after an attempt,
        // with a pause so a failing server isn't asked in a loop. Not when
        // the server is unreachable or throttling: the button still works.
        if (STOP_AUTOFILL.has(kind)) return;
        window.setTimeout(() => {
          if (current()) startAutofill();
        }, 1000);
      }
    })();
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: starts once passkeys are known to be on.
  useEffect(() => {
    if (!showPasskey) return;
    startAutofill();
    return () => {
      autofillRun.current++;
      cancelPasskeyCeremony();
    };
  }, [showPasskey]);

  /** The explicit path: the browser's own passkey sheet (other devices, QR). */
  async function passkeySignIn() {
    if (passkeyBusy) return;
    // Takes over from the autofill request (only one ceremony at a time).
    autofillRun.current++;
    setPasskeyProblem(null);
    setProblem(null);
    setPasskeyBusy(true);
    try {
      await signInWithPasskey(client);
      passkeySignedIn();
    } catch (error) {
      setPasskeyBusy(false);
      passkeyFailed(error, false);
      startAutofill();
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;
    const address = normaliseEmail(email);
    if (!address) {
      setEmailError("Enter an email address like name@example.com.");
      return;
    }
    if (captcha.blocking) {
      setProblem({ message: "Complete the “I'm human” check first.", tone: "info" });
      return;
    }
    setEmailError(null);
    setProblem(null);
    inFlight.current = true;
    setBusy(true);
    const failed = await onSend({ email: address, name: name.trim() || undefined });
    inFlight.current = false;
    setBusy(false);
    if (failed) setProblem(failed);
    else rememberMethod("email");
  }

  /** A full-page redirect to Google; the handoff remembers the method once it worked. */
  async function google() {
    if (googleBusy) return;
    setGoogleBusy(true);
    setGoogleProblem(null);
    try {
      const { url } = await client.googleSignIn({ returnTo });
      browser.assign(url);
    } catch (error) {
      setGoogleBusy(false);
      setGoogleProblem(startGoogleProblem(error));
    }
  }

  return (
    <div className="dd-swap">
      <div className="dd-card-head">
        {toolChip}
        <CardTitle id={titleId} ref={titleRef}>
          {signup ? "Create your account" : appName ? "Sign in" : `Sign in to ${SUITE_NAME}`}
        </CardTitle>
        {appName ? (
          <p className="dd-lede">
            to continue to <strong>{appName}</strong>.
          </p>
        ) : null}
      </div>

      <form className="dd-stack" noValidate onSubmit={(e) => void onSubmit(e)}>
        {signup ? (
          <TextField
            label="Your name"
            name="name"
            autoComplete="name"
            maxLength={80}
            value={name}
            readOnly={busy}
            onChange={(e) => setName(e.currentTarget.value)}
            hint="Optional. What the tools should call you."
          />
        ) : null}
        <TextField
          label="Email address"
          name="email"
          type="email"
          inputMode="email"
          // "webauthn" last: the browser offers passkeys in this field's
          // suggestions (passkey autofill, started on load).
          autoComplete="email webauthn"
          autoCapitalize="none"
          spellCheck={false}
          required
          autoFocus={!signup && prefersAutofocus()}
          value={email}
          readOnly={busy}
          onChange={(e) => {
            setEmail(e.currentTarget.value);
            if (emailError) setEmailError(null);
          }}
          error={emailError}
          hint="We'll email you a sign-in link and a code. No password."
        />
        {configFailed ? (
          <p className="dd-small">
            Couldn't load the sign-in check.{" "}
            <Button variant="plain" inline onClick={onRetryConfig}>
              Try again
            </Button>
          </p>
        ) : (
          captcha.widget
        )}
        <FieldMessage message={problem?.message ?? null} tone={problem?.tone ?? "danger"} />
        <Button
          type="submit"
          full
          loading={busy}
          loadingLabel="Sending…"
          icon={<Icon name="envelope" variant="regular" />}
        >
          Continue with email
          {last === "email" && (showGoogle || showPasskey) ? <Tag brass>Last used</Tag> : null}
        </Button>
      </form>

      {showGoogle || showPasskey ? (
        <div className="dd-stack dd-stack--tight">
          <OrDivider />
          {showGoogle ? (
            <Button
              variant="outlined"
              className="dd-btn--provider"
              loading={googleBusy}
              icon={<img src="/icons/google-g.svg" alt="" width={18} height={18} />}
              onClick={() => void google()}
            >
              Sign in with Google
              {last === "google" ? <Tag brass>Last used</Tag> : null}
            </Button>
          ) : null}
          {showGoogle ? (
            <>
              <p className="dd-small dd-note" role="status">
                {googleShown?.tone === "info" ? googleShown.message : null}
              </p>
              <FieldMessage message={googleShown?.tone === "danger" ? googleShown.message : null} />
            </>
          ) : null}
          {showPasskey ? (
            <>
              <Button
                variant="outlined"
                className="dd-btn--provider"
                icon={<Icon name="key" />}
                loading={passkeyBusy}
                loadingLabel="Waiting for your passkey…"
                onClick={() => void passkeySignIn()}
              >
                Sign in with a passkey
                {last === "passkey" ? <Tag brass>Last used</Tag> : null}
              </Button>
              {/* Notes ("No passkey was used…") are quiet; failures are alerts. */}
              <p className="dd-small dd-note" role="status">
                {passkeyProblem?.tone === "info" ? passkeyProblem.message : null}
              </p>
              <FieldMessage
                message={passkeyProblem?.tone === "danger" ? passkeyProblem.message : null}
              />
            </>
          ) : null}
        </div>
      ) : null}

      <div className="dd-small dd-stack dd-stack--tight">
        <p>
          {signup
            ? "Already have an account? The same form signs you in."
            : "New here? The same form creates your account."}
        </p>
        {appName ? null : (
          <p>One account for Planning Poker, Tidemark, Sandglass and Sprint Diary.</p>
        )}
      </div>
    </div>
  );
}

function CodeStep({
  sent,
  titleId,
  titleRef,
  toolChip,
  captcha,
  onResend,
  onChange,
  onSignedIn,
}: {
  sent: Sent;
  titleId: string;
  titleRef: React.Ref<HTMLHeadingElement>;
  toolChip: React.ReactNode;
  captcha: ReturnType<typeof useTurnstile>;
  onResend: () => Promise<Problem | null>;
  onChange: () => void;
  onSignedIn: () => void;
}) {
  const client = useClient();
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [shake, setShake] = useState(0);
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(() => Date.now() + RESEND_COOLDOWN_MS);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);
  const [canSendAnnounced, setCanSendAnnounced] = useState(false);
  // A ref, not just state: auto-submit and Enter can fire in the same tick,
  // and every try costs one of the code's five attempts.
  const inFlight = useRef(false);
  const done = useRef(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const now = useNow(!canSendAnnounced);
  const wait = secondsLeft(resendAt, now);

  useEffect(() => {
    if (wait === 0 && !canSendAnnounced) setCanSendAnnounced(true);
  }, [wait, canSendAnnounced]);

  function signedIn() {
    if (done.current) return;
    done.current = true;
    onSignedIn();
  }

  // The link may be confirmed in another tab: check the session every 5 s
  // while this tab is visible, and as soon as it becomes visible again.
  // biome-ignore lint/correctness/useExhaustiveDependencies: set up once.
  useEffect(() => {
    let stopped = false;
    const check = () => {
      if (stopped || document.visibilityState !== "visible" || inFlight.current) return;
      client.session().then(
        (user) => {
          if (user && !stopped) signedIn();
        },
        () => undefined,
      );
    };
    const id = window.setInterval(check, SESSION_POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      stopped = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  async function verify(value: string) {
    if (inFlight.current) return;
    const digits = cleanCode(value);
    if (digits.length !== 6) {
      setProblem({ message: "Enter the 6-digit code from the email.", tone: "danger" });
      return;
    }
    inFlight.current = true;
    setProblem(null);
    setResent(false);
    setBusy(true);
    try {
      await client.verifyCode({ email: sent.email, otp: digits, name: sent.name });
      signedIn();
    } catch (error) {
      inFlight.current = false;
      setBusy(false);
      const failed = codeProblem(error);
      setProblem(failed);
      if (failed.tone === "danger") setShake((n) => n + 1);
      codeRef.current?.select();
    }
  }

  async function resend() {
    if (resending || wait > 0) return;
    setProblem(null);
    setResent(false);
    setResending(true);
    const failed = await onResend();
    setResending(false);
    if (failed) {
      setProblem(failed);
      return;
    }
    setCode("");
    setResent(true);
    setCanSendAnnounced(false);
    setResendAt(Date.now() + RESEND_COOLDOWN_MS);
    codeRef.current?.focus();
  }

  return (
    <div className="dd-swap">
      <div className="dd-card-head">
        {toolChip}
        <CardTitle id={titleId} ref={titleRef}>
          Check your inbox
        </CardTitle>
        <p className="dd-lede">
          We sent a sign-in link and a 6-digit code to <strong>{sent.email}</strong>.{" "}
          <Button variant="plain" inline onClick={onChange} aria-label="Change email address">
            Change
          </Button>
        </p>
        <p className="dd-lede">Click the link, or enter the code here.</p>
      </div>

      <form
        className="dd-stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void verify(code);
        }}
      >
        <CodeInput
          ref={codeRef}
          value={code}
          shake={shake}
          hint="It expires in 15 minutes."
          error={problem?.message ?? null}
          errorTone={problem?.tone ?? "danger"}
          onChange={(digits) => {
            setCode(digits);
            if (problem) setProblem(null);
            // Typing, pasting or autofilling the sixth digit signs in straight away.
            if (digits.length === 6) void verify(digits);
          }}
        />
        <Button type="submit" full loading={busy} loadingLabel="Signing in…">
          Sign in
        </Button>
      </form>

      <div className="dd-stack dd-stack--tight">
        {captcha.widget}
        <p className="dd-small">
          Didn't get it?{" "}
          <Button
            variant="plain"
            inline
            loading={resending}
            aria-disabled={wait > 0 || captcha.blocking ? true : undefined}
            onClick={() => void resend()}
          >
            {wait > 0 ? `Send again in ${wait} s` : "Send again"}
          </Button>
        </p>
        {resent ? (
          <p className="dd-small" role="status">
            Sent. The newest code replaces the old one; earlier links still work.
          </p>
        ) : canSendAnnounced ? (
          <p className="dd-visually-hidden" role="status">
            You can send again.
          </p>
        ) : null}
        <p className="dd-small">
          If you use the link, it opens in a new tab. You can close this one.
        </p>
      </div>
    </div>
  );
}
