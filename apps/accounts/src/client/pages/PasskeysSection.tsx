/**
 * The account page's passkeys (design 3.7): list, add, rename, remove.
 * Adding one needs a session less than a day old; an older one confirms by
 * email code first, right here (docs/accounts/passkeys-research.md, 3).
 */
import type WaDialog from "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { PasskeyList, PasskeyView, SessionUser } from "../api";
import { Button, CodeInput, FieldMessage, Icon, Tag, TextField } from "../components/ui";
import { useClient } from "../hooks";
import { cleanCode, loginPath } from "../lib/destination";
import { addPasskeyProblem, codeProblem, type Problem, sendEmailProblem } from "../lib/messages";
import {
  addPasskey,
  formatDay,
  formatLastUsed,
  PasskeyError,
  passkeysSupported,
  signalAccountPasskeys,
  signalRemovedPasskey,
} from "../lib/passkeys";
import { useTurnstile } from "../useTurnstile";

type Status = { message: string; tone: "ok" | "info" | "danger" } | null;

export function PasskeysSection({ user }: { user: SessionUser }) {
  const client = useClient();
  const navigate = useNavigate();
  const supported = passkeysSupported();
  const [list, setList] = useState<PasskeyList | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [highlight, setHighlight] = useState<string | null>(null);
  const [removing, setRemoving] = useState<PasskeyView | null>(null);
  const addRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  async function load(): Promise<PasskeyList | null> {
    try {
      const next = await client.passkeys();
      setList(next);
      setLoadFailed(false);
      return next;
    } catch {
      setLoadFailed(true);
      return null;
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on arrival.
  useEffect(() => {
    void load().then((loaded) => {
      // Tell the password manager what this account still accepts, so
      // passkeys removed elsewhere stop being offered (Signal API).
      if (loaded?.rpId) void signalAccountPasskeys(loaded.rpId, user, loaded.passkeys);
    });
  }, []);

  useEffect(() => {
    if (!highlight) return;
    const id = window.setTimeout(() => setHighlight(null), 2000);
    return () => window.clearTimeout(id);
  }, [highlight]);

  async function add() {
    if (adding) return;
    setStatus(null);
    if (list && !list.fresh) {
      setConfirming(true);
      return;
    }
    setAdding(true);
    try {
      const passkey = await addPasskey(client);
      setList((current) =>
        current ? { ...current, passkeys: [...current.passkeys, passkey] } : current,
      );
      setHighlight(passkey.id);
      setStatus({ message: "Passkey added.", tone: "ok" });
    } catch (error) {
      const kind = error instanceof PasskeyError ? error.kind : "failed";
      if (kind === "signed_out") {
        navigate(loginPath({ next: "/account", notice: "session-ended" }), { replace: true });
        return;
      }
      if (kind === "not_fresh") {
        setList((current) => (current ? { ...current, fresh: false } : current));
        setConfirming(true);
        return;
      }
      const problem = addPasskeyProblem(kind);
      if (problem) setStatus(problem);
    } finally {
      setAdding(false);
    }
  }

  const passkeys = list?.passkeys ?? [];

  return (
    <div className="dd-passkeys" data-method="passkeys">
      <div className="dd-passkeys-head">
        <h3 id={titleId} className="dd-h3">
          Passkeys
        </h3>
        {supported ? (
          <Button
            ref={addRef}
            variant="outlined"
            icon={<Icon name="key" />}
            loading={adding}
            loadingLabel="Waiting for your device…"
            aria-expanded={confirming || undefined}
            onClick={() => void add()}
          >
            Add a passkey
          </Button>
        ) : null}
      </div>
      {supported ? null : <p className="dd-small">This browser doesn't support passkeys.</p>}

      {confirming ? (
        <Reauth
          email={user.email}
          onConfirmed={async () => {
            setConfirming(false);
            await load();
            setStatus({
              message: "Confirmed. You can add a passkey now.",
              tone: "info",
            });
            addRef.current?.focus();
          }}
          onCancel={() => {
            setConfirming(false);
            addRef.current?.focus();
          }}
        />
      ) : null}

      <p className="dd-small dd-note dd-passkeys-status" role="status" data-tone={status?.tone}>
        {status && status.tone !== "danger" ? (
          <>
            {status.tone === "ok" ? <Icon name="circle-check" /> : null}
            {status.message}
          </>
        ) : null}
      </p>
      <FieldMessage message={status?.tone === "danger" ? status.message : null} />

      {loadFailed ? (
        <p className="dd-small">
          Couldn't load your passkeys.{" "}
          <Button variant="plain" inline onClick={() => void load()}>
            Try again
          </Button>
        </p>
      ) : list === null ? null : passkeys.length === 0 ? (
        <p className="dd-method-detail">
          No passkeys yet. A passkey signs you in with your fingerprint, face or screen lock,
          without waiting for an email.
        </p>
      ) : (
        <ul className="dd-methods dd-passkey-list" aria-labelledby={titleId}>
          {passkeys.map((passkey) => (
            <PasskeyRow
              key={passkey.id}
              passkey={passkey}
              highlight={highlight === passkey.id}
              onRenamed={(renamed) =>
                setList((current) =>
                  current
                    ? {
                        ...current,
                        passkeys: current.passkeys.map((p) => (p.id === renamed.id ? renamed : p)),
                      }
                    : current,
                )
              }
              onRemove={() => setRemoving(passkey)}
            />
          ))}
        </ul>
      )}
      {passkeys.length > 0 ? (
        <p className="dd-small">
          Removing a passkey here stops it signing in. Remove it from your device's password manager
          too.
        </p>
      ) : null}

      <RemoveDialog
        passkey={removing}
        onClose={() => setRemoving(null)}
        onRemoved={(removed, signal) => {
          setRemoving(null);
          setList((current) =>
            current
              ? { ...current, passkeys: current.passkeys.filter((p) => p.id !== removed.id) }
              : current,
          );
          setStatus({ message: `Removed “${removed.name}”.`, tone: "info" });
          if (list?.rpId) void signalRemovedPasskey(list.rpId, signal);
          addRef.current?.focus();
        }}
      />
    </div>
  );
}

function PasskeyRow({
  passkey,
  highlight,
  onRenamed,
  onRemove,
}: {
  passkey: PasskeyView;
  highlight: boolean;
  onRenamed: (passkey: PasskeyView) => void;
  onRemove: () => void;
}) {
  const client = useClient();
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(passkey.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const renameRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);

  /** Set when the field closes: focus goes back to the button that opened it. */
  const [refocus, setRefocus] = useState(false);

  useEffect(() => {
    if (editing) fieldRef.current?.select();
    else if (refocus) {
      renameRef.current?.focus();
      setRefocus(false);
    }
  }, [editing, refocus]);

  function stop() {
    setEditing(false);
    setError(null);
    setName(passkey.name);
    setRefocus(true);
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = name.trim();
    if (!value) return setError("Enter a name.");
    if (value.length > 80) return setError("Use at most 80 characters.");
    if (value === passkey.name) return stop();
    setBusy(true);
    try {
      onRenamed(await client.renamePasskey(passkey.id, value));
      setBusy(false);
      setEditing(false);
      setError(null);
      setRefocus(true);
    } catch {
      setBusy(false);
      setError("Couldn't rename the passkey. Try again.");
    }
  }

  return (
    <li className="dd-method dd-passkey" data-new={highlight ? "" : undefined}>
      <Icon name="key" />
      {editing ? (
        <form
          className="dd-passkey-rename"
          noValidate
          onSubmit={(e) => void save(e)}
          onKeyDown={(e) => {
            if (e.key === "Escape") {
              e.preventDefault();
              stop();
            }
          }}
        >
          <TextField
            ref={fieldRef}
            label="Passkey name"
            name="passkey-name"
            autoComplete="off"
            maxLength={80}
            value={name}
            error={error}
            onChange={(e) => setName(e.currentTarget.value)}
          />
          <div className="dd-row dd-row--compact">
            <Button type="submit" loading={busy} loadingLabel="Saving…">
              Save
            </Button>
            <Button variant="plain" onClick={stop}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <>
          <div className="dd-method-body">
            <span className="dd-method-title dd-passkey-name">
              <span>{passkey.name}</span>
              <Tag>{passkey.synced ? "Synced" : "This device only"}</Tag>
            </span>
            <span className="dd-method-detail">
              Added {formatDay(passkey.createdAt)} · {formatLastUsed(passkey.lastUsedAt)}
            </span>
          </div>
          <div className="dd-method-actions">
            <Button
              ref={renameRef}
              variant="plain"
              aria-label={`Rename ${passkey.name}`}
              onClick={() => setEditing(true)}
            >
              Rename
            </Button>
            <Button
              variant="plain"
              className="dd-btn--plain-danger"
              aria-label={`Remove ${passkey.name}`}
              onClick={onRemove}
            >
              Remove
            </Button>
          </div>
        </>
      )}
    </li>
  );
}

function RemoveDialog({
  passkey,
  onClose,
  onRemoved,
}: {
  passkey: PasskeyView | null;
  onClose: () => void;
  onRemoved: (
    passkey: PasskeyView,
    signal: { credentialId: string; userHandle: string | null },
  ) => void;
}) {
  const client = useClient();
  const dialogRef = useRef<WaDialog | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Keeps the name on screen while the dialog closes.
  const [shown, setShown] = useState<PasskeyView | null>(null);
  if (passkey && passkey !== shown) setShown(passkey);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onHide = () => {
      setError(null);
      setBusy(false);
      onClose();
    };
    const onShown = () => cancelRef.current?.focus();
    dialog.addEventListener("wa-after-hide", onHide);
    dialog.addEventListener("wa-after-show", onShown);
    return () => {
      dialog.removeEventListener("wa-after-hide", onHide);
      dialog.removeEventListener("wa-after-show", onShown);
    };
  }, [onClose]);

  async function remove() {
    if (!passkey || busy) return;
    setBusy(true);
    setError(null);
    try {
      const signal = await client.deletePasskey(passkey.id);
      setBusy(false);
      onRemoved(passkey, signal);
    } catch {
      setBusy(false);
      setError("Couldn't remove the passkey. Try again.");
    }
  }

  return (
    <wa-dialog
      ref={(element: WaDialog) => {
        dialogRef.current = element;
      }}
      className="dd-dialog"
      label={`Remove “${shown?.name ?? "passkey"}”?`}
      open={passkey !== null}
      light-dismiss
    >
      <p>
        You won't be able to sign in with it any more. Remove it from your device's password manager
        too.
      </p>
      <FieldMessage message={error} />
      <div slot="footer" className="dd-dialog-actions">
        <Button ref={cancelRef} variant="outlined" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="danger-fill"
          loading={busy}
          loadingLabel="Removing…"
          onClick={() => void remove()}
        >
          Remove
        </Button>
      </div>
    </wa-dialog>
  );
}

/**
 * "For your security, confirm it's you": a sign-in code by email, inline,
 * which starts a fresh session (better-auth's freshAge is one day).
 */
function Reauth({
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
