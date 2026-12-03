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
import { codeProblem, loginErrorNotice, type Problem, sendEmailProblem } from "../lib/messages";
import { lastMethod, rememberMethod } from "../lib/methods";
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

  /** Signed in: on to the handoff (or the local page that sent us here). */
  function finish() {
    forgetPending();
    if (next) navigate(next, { replace: true });
    else navigate(handoffPath(destination.url), { replace: true });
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

  const errorNotice = loginErrorNotice(params.get("error"));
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
          {errorNotice && !sent ? (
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
            onSignedIn={finish}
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
  onSend,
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
  onSend: (to: Sent) => Promise<Problem | null>;
}) {
  const client = useClient();
  const [email, setEmail] = useState(defaultEmail);
  const [name, setName] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [passkeyNote, setPasskeyNote] = useState(false);
  const inFlight = useRef(false);
  const last = lastMethod();

  const showGoogle = config?.google === true;
  const showPasskey =
    config?.passkeys === true && typeof window !== "undefined" && "PublicKeyCredential" in window;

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

  async function google() {
    setGoogleBusy(true);
    try {
      const { url } = await client.googleSignIn({ returnTo });
      rememberMethod("google");
      browser.assign(url);
    } catch (error) {
      setGoogleBusy(false);
      setProblem(sendEmailProblem(error));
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
          autoComplete="username webauthn"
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
          {showPasskey ? (
            <>
              <Button
                variant="outlined"
                className="dd-btn--provider"
                icon={<Icon name="key" />}
                // Passkeys arrive with M8; until then the flag stays off.
                onClick={() => setPasskeyNote(true)}
              >
                Use a passkey
                {last === "passkey" ? <Tag brass>Last used</Tag> : null}
              </Button>
              {passkeyNote ? (
                <p className="dd-small" role="status">
                  No passkey was used. You can sign in with email instead.
                </p>
              ) : null}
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
