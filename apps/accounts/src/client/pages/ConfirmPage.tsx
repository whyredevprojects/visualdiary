/**
 * /auth/confirm#token=…: where the emailed link lands (design 3.3). Loading
 * the page requests nothing (mail scanners open links); the token is used
 * only when **Sign in** is pressed.
 */
import { SUITE_NAME } from "@workspace/accounts/apps";
import { forgetLinkToken, takeLinkToken } from "@workspace/accounts/client/core";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { AuthCard, AuthLayout, CardTitle, DrawerMark } from "../components/layout";
import { Button, CodeInput, FieldMessage, Notice, TextField } from "../components/ui";
import { prefersAutofocus, useClient, useDocumentTitle, useFocusOnChange } from "../hooks";
import {
  cleanCode,
  forgetPending,
  handoffPath,
  hasToolContext,
  loginPath,
  normaliseEmail,
  readPending,
  rememberEmail,
  resolveDestination,
} from "../lib/destination";
import { codeProblem, linkFailure, OFFLINE, type Problem, RATE_LIMITED } from "../lib/messages";
import { rememberMethod } from "../lib/methods";

type Stage =
  | { kind: "ready" }
  | { kind: "wrong-account"; email: string; redirect: string }
  | { kind: "unusable" }
  | { kind: "restricted" };

export function ConfirmPage() {
  const client = useClient();
  const navigate = useNavigate();
  // Read once: strips the fragment from the address bar; makes no request.
  const [token] = useState(() => takeLinkToken());
  const [pending] = useState(() => readPending());
  const [stage, setStage] = useState<Stage>(() =>
    token ? { kind: "ready" } : { kind: "unusable" },
  );
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const inFlight = useRef(false);
  const titleId = useId();
  const titleRef = useFocusOnChange<HTMLHeadingElement>(stage.kind);
  const signInRef = useRef<HTMLButtonElement>(null);
  // The one thing to do here: focus it (design 3.3, "Autofocused").
  useEffect(() => {
    signInRef.current?.focus();
  }, []);

  const remembered = pending ? resolveDestination(pending.returnTo) : null;
  const rememberedApp = remembered && hasToolContext(remembered) ? remembered.app : null;

  useDocumentTitle(
    stage.kind === "wrong-account"
      ? "Check the account"
      : stage.kind === "unusable"
        ? "This link can't be used"
        : stage.kind === "restricted"
          ? "This address can't sign in here"
          : "Sign in",
  );

  function go(redirect: string) {
    forgetPending();
    // The handoff page re-validates the destination; anything the registry
    // refuses lands on the home app.
    navigate(handoffPath(redirect, { afterEmail: true }), { replace: true });
  }

  async function confirm() {
    if (!token || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setProblem(null);
    try {
      const result = await client.confirmLink(token);
      forgetLinkToken();
      rememberMethod("email");
      // Login CSRF guard: the link signed in a different account than the
      // one this browser asked for. Say so instead of carrying on.
      if (pending && result.email && result.email !== pending.email) {
        forgetPending();
        setBusy(false);
        setStage({ kind: "wrong-account", email: result.email, redirect: result.redirect });
        return;
      }
      if (result.email) rememberEmail(result.email);
      go(result.redirect);
    } catch (error) {
      inFlight.current = false;
      setBusy(false);
      const failure = linkFailure(error);
      if (failure === "offline") setProblem(OFFLINE);
      else if (failure === "rate_limited") setProblem(RATE_LIMITED);
      else if (failure === "domain_restricted") {
        forgetLinkToken();
        setStage({ kind: "restricted" });
      } else if (failure === "unusable") {
        forgetLinkToken();
        setStage({ kind: "unusable" });
      } else setProblem("Something jammed. Try again in a moment.");
    }
  }

  if (stage.kind === "wrong-account") {
    return (
      <WrongAccount
        email={stage.email}
        titleId={titleId}
        titleRef={titleRef}
        onContinue={() => go(stage.redirect)}
      />
    );
  }

  if (stage.kind === "restricted") {
    return (
      <AuthLayout>
        <AuthCard labelledBy={titleId}>
          <div className="dd-card-head">
            <CardTitle id={titleId} ref={titleRef}>
              This address can't sign in here
            </CardTitle>
            <p className="dd-lede">Sign in with a different email address.</p>
          </div>
          <a
            className="dd-btn dd-btn--primary dd-btn--full"
            href={loginPath({ returnTo: remembered?.valid ? remembered.url : null })}
          >
            Use a different address
          </a>
        </AuthCard>
      </AuthLayout>
    );
  }

  if (stage.kind === "unusable") {
    return (
      <AuthLayout>
        <AuthCard labelledBy={titleId}>
          <div className="dd-card-head">
            <CardTitle id={titleId} ref={titleRef}>
              This link can't be used
            </CardTitle>
            <p className="dd-lede">
              {token
                ? "It may have expired or been used already."
                : "The link is incomplete. It may have been cut off when it was copied."}{" "}
              You can still sign in with the code from the same email.
            </p>
          </div>
          <CodeFallback
            defaultEmail={pending?.email ?? ""}
            onSignedIn={() => go(remembered?.url ?? "")}
          />
          <a
            className="dd-btn dd-btn--outlined dd-btn--full"
            href={loginPath({ returnTo: remembered?.valid ? remembered.url : null })}
          >
            Email me a new link
          </a>
        </AuthCard>
      </AuthLayout>
    );
  }

  return (
    <AuthLayout>
      <AuthCard labelledBy={titleId}>
        <div className="dd-card-head dd-card-head--center">
          <DrawerMark size={40} className="dd-mark dd-mark--40" />
          <CardTitle id={titleId} ref={titleRef}>
            Sign in to {SUITE_NAME}
          </CardTitle>
          {rememberedApp ? (
            <p className="dd-lede">
              You'll continue to <strong>{rememberedApp.name}</strong>.
            </p>
          ) : null}
        </div>
        <Button
          ref={signInRef}
          full
          loading={busy}
          loadingLabel="Signing in…"
          onClick={() => void confirm()}
        >
          Sign in
        </Button>
        <FieldMessage message={problem} />
        <p className="dd-small">This link works once and expires 15 minutes after it was sent.</p>
      </AuthCard>
    </AuthLayout>
  );
}

function WrongAccount({
  email,
  titleId,
  titleRef,
  onContinue,
}: {
  email: string;
  titleId: string;
  titleRef: React.Ref<HTMLHeadingElement>;
  onContinue: () => void;
}) {
  const client = useClient();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function signOut() {
    setSigningOut(true);
    try {
      await client.signOut();
      navigate("/signed-out", { replace: true });
    } catch {
      setSigningOut(false);
      setProblem("Couldn't sign out. Try again.");
    }
  }

  return (
    <AuthLayout>
      <AuthCard labelledBy={titleId}>
        <div className="dd-card-head">
          <CardTitle id={titleId} ref={titleRef}>
            Check the account
          </CardTitle>
          <Notice>
            You're now signed in as <strong>{email}</strong>. If that's not your account, sign out.
          </Notice>
        </div>
        <div className="dd-row">
          <Button onClick={onContinue}>Continue</Button>
          <Button variant="outlined" loading={signingOut} onClick={() => void signOut()}>
            Sign out
          </Button>
        </div>
        <FieldMessage message={problem} />
      </AuthCard>
    </AuthLayout>
  );
}

/** The code path in place, for a link that can't be used (design 3.3). */
function CodeFallback({
  defaultEmail,
  onSignedIn,
}: {
  defaultEmail: string;
  onSignedIn: () => void;
}) {
  const client = useClient();
  const [email, setEmail] = useState(defaultEmail);
  const [emailError, setEmailError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const address = normaliseEmail(email);
    if (!address) return setEmailError("Enter the address the email was sent to.");
    setEmailError(null);
    const digits = cleanCode(code);
    if (digits.length !== 6) {
      return setProblem({ message: "Enter the 6-digit code from the email.", tone: "danger" });
    }
    setProblem(null);
    setBusy(true);
    try {
      await client.verifyCode({ email: address, otp: digits });
      rememberEmail(address);
      onSignedIn();
    } catch (error) {
      setBusy(false);
      setProblem(codeProblem(error));
    }
  }

  return (
    <form className="dd-stack" noValidate onSubmit={(e) => void onSubmit(e)}>
      <TextField
        label="Email address"
        name="email"
        type="email"
        inputMode="email"
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        autoFocus={!defaultEmail && prefersAutofocus()}
        value={email}
        error={emailError}
        onChange={(e) => setEmail(e.currentTarget.value)}
      />
      <CodeInput
        value={code}
        onChange={setCode}
        hint="From the same email. It expires 15 minutes after it was sent."
        error={problem?.message ?? null}
        errorTone={problem?.tone ?? "danger"}
      />
      <Button type="submit" full loading={busy} loadingLabel="Signing in…">
        Sign in
      </Button>
    </form>
  );
}
