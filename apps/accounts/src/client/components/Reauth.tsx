/**
 * "For your security, confirm it's you": a sign-in code by email, inline,
 * which starts a fresh session (better-auth's freshAge is one day). The
 * account page shows it before adding a passkey or connecting Google with an
 * older session.
 */
import { useEffect, useRef, useState } from "react";
import { useClient } from "../hooks";
import { cleanCode } from "../lib/destination";
import { codeProblem, type Problem, sendEmailProblem } from "../lib/messages";
import { useTurnstile } from "../useTurnstile";
import { Button, CodeInput, FieldMessage, Icon } from "./ui";

export function Reauth({
  email,
  onConfirmed,
  onCancel,
}: {
  email: string;
  onConfirmed: () => Promise<void>;
  onCancel: () => void;
}) {
  const client = useClient();
  const [config, setConfig] = useState<string | null | undefined>(undefined);
  const captcha = useTurnstile(config, "reauth");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const inFlight = useRef(false);
  const headingRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
    client.config(null).then(
      (c) => setConfig(c.turnstileSiteKey),
      () => setConfig(null),
    );
  }, [client]);

  async function send() {
    if (busy) return;
    if (captcha.blocking) {
      setProblem({ message: "Complete the “I'm human” check first.", tone: "info" });
      return;
    }
    setBusy(true);
    setProblem(null);
    try {
      await client.sendSignInEmail({
        email,
        returnTo: `${window.location.origin}/account`,
        turnstileToken: captcha.token,
      });
      setSent(true);
    } catch (error) {
      setProblem(sendEmailProblem(error));
    } finally {
      setBusy(false);
      captcha.reset();
    }
  }

  async function verify(value: string) {
    if (inFlight.current) return;
    const digits = cleanCode(value);
    if (digits.length !== 6) {
      setProblem({ message: "Enter the 6-digit code from the email.", tone: "danger" });
      return;
    }
    inFlight.current = true;
    setBusy(true);
    setProblem(null);
    try {
      await client.verifyCode({ email, otp: digits });
      await onConfirmed();
    } catch (error) {
      inFlight.current = false;
      setBusy(false);
      setProblem(codeProblem(error));
    }
  }

  return (
    <div className="dd-reauth">
      <p className="dd-reauth-title" tabIndex={-1} ref={headingRef}>
        For your security, confirm it's you.
      </p>
      {sent ? (
        <form
          className="dd-stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void verify(code);
          }}
        >
          <p className="dd-small">
            We sent a 6-digit code to <strong>{email}</strong>. It expires in 15 minutes.
          </p>
          <CodeInput
            value={code}
            autoFocus
            error={problem?.message ?? null}
            errorTone={problem?.tone ?? "danger"}
            onChange={(digits) => {
              setCode(digits);
              if (problem) setProblem(null);
              if (digits.length === 6) void verify(digits);
            }}
          />
          <div className="dd-row">
            <Button type="submit" loading={busy} loadingLabel="Checking…">
              Confirm
            </Button>
            <Button variant="plain" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="dd-stack">
          <p className="dd-small">
            Your last sign-in was more than a day ago. We'll email a 6-digit code to{" "}
            <strong>{email}</strong>.
          </p>
          {captcha.widget}
          <FieldMessage message={problem?.message ?? null} tone={problem?.tone ?? "danger"} />
          <div className="dd-row">
            <Button
              icon={<Icon name="envelope" variant="regular" />}
              loading={busy}
              loadingLabel="Sending…"
              onClick={() => void send()}
            >
              Email me a code
            </Button>
            <Button variant="plain" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
