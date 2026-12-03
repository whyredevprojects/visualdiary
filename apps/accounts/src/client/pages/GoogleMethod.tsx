/**
 * The account page's Google row (design 3.6, plan M6): "Connected as …" with
 * Disconnect, or "Not connected" with Connect. Connecting needs a session
 * under a day old, like adding a passkey; an older one confirms by email
 * code first, right here. Connect leaves for Google and comes back to
 * `/account?google=connected` or `/account?google_error=<code>`.
 */
import type WaDialog from "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import { ApiError, type GoogleStatus, type SessionUser } from "../api";
import { Reauth } from "../components/Reauth";
import { Button, FieldMessage, Icon } from "../components/ui";
import { useClient } from "../hooks";
import { loginPath } from "../lib/destination";
import { connectGoogleProblem, type Problem, startGoogleProblem } from "../lib/messages";
import { rememberMethod } from "../lib/methods";

type Status = { message: string; tone: "ok" | Problem["tone"] } | null;

/** What the page says on its way back from Google, read once. */
function arrival(params: URLSearchParams): Status {
  if (params.get("google") === "connected") {
    return { message: "Google connected. You can sign in with it now.", tone: "ok" };
  }
  return connectGoogleProblem(params.get("google_error"));
}

export function GoogleMethod({ user }: { user: SessionUser }) {
  const client = useClient();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [status, setStatus] = useState<GoogleStatus | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [problem, setProblem] = useState<Status>(() => arrival(params));
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const connectRef = useRef<HTMLButtonElement>(null);

  // The query string has been read: keep it out of the address bar and history.
  useEffect(() => {
    if (params.has("google") || params.has("google_error")) {
      if (params.get("google") === "connected") rememberMethod("google");
      navigate("/account", { replace: true });
    }
  }, [params, navigate]);

  async function load(): Promise<GoogleStatus | null> {
    try {
      const next = await client.googleStatus();
      setStatus(next);
      setLoadFailed(false);
      return next;
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        navigate(loginPath({ next: "/account", notice: "session-ended" }), { replace: true });
      }
      setLoadFailed(true);
      return null;
    }
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: once, on arrival.
  useEffect(() => {
    void load();
  }, []);

  async function connect() {
    if (busy) return;
    setProblem(null);
    if (status && !status.fresh) {
      setConfirming(true);
      return;
    }
    setBusy(true);
    try {
      const { url } = await client.connectGoogle();
      window.location.assign(url);
    } catch (error) {
      setBusy(false);
      if (error instanceof ApiError && error.code === "SESSION_NOT_FRESH") {
        setStatus((current) => (current ? { ...current, fresh: false } : current));
        setConfirming(true);
        return;
      }
      if (error instanceof ApiError && error.status === 401) {
        navigate(loginPath({ next: "/account", notice: "session-ended" }), { replace: true });
        return;
      }
      if (error instanceof ApiError && error.status === 409) {
        await load();
        return;
      }
      setProblem(startGoogleProblem(error));
    }
  }

  const account = status?.account ?? null;

  return (
    <li className="dd-method dd-method--google" data-method="google">
      <img src="/icons/google-g.svg" alt="" width={20} height={20} />
      <div className="dd-method-body">
        <span className="dd-method-title">Google</span>
        <span className="dd-method-detail">
          {loadFailed ? (
            <>
              Couldn't load.{" "}
              <Button variant="plain" inline onClick={() => void load()}>
                Try again
              </Button>
            </>
          ) : status === null ? (
            "Checking…"
          ) : account ? (
            account.email ? (
              <>
                Connected as <strong>{account.email}</strong>
              </>
            ) : (
              "Connected"
            )
          ) : (
            "Not connected"
          )}
        </span>
      </div>
      {status ? (
        <div className="dd-method-actions">
          {account ? (
            <Button variant="plain" onClick={() => setDisconnecting(true)}>
              Disconnect
            </Button>
          ) : (
            <Button
              ref={connectRef}
              variant="outlined"
              loading={busy}
              loadingLabel="Opening Google…"
              aria-expanded={confirming || undefined}
              onClick={() => void connect()}
            >
              Connect
            </Button>
          )}
        </div>
      ) : null}

      <div className="dd-method-more">
        {confirming ? (
          <Reauth
            email={user.email}
            onConfirmed={async () => {
              setConfirming(false);
              await load();
              setProblem({ message: "Confirmed. You can connect Google now.", tone: "info" });
              connectRef.current?.focus();
            }}
            onCancel={() => {
              setConfirming(false);
              connectRef.current?.focus();
            }}
          />
        ) : null}
        <p className="dd-small dd-note dd-passkeys-status" role="status" data-tone={problem?.tone}>
          {problem && problem.tone !== "danger" ? (
            <>
              {problem.tone === "ok" ? <Icon name="circle-check" /> : null}
              {problem.message}
            </>
          ) : null}
        </p>
        <FieldMessage message={problem?.tone === "danger" ? problem.message : null} />
      </div>

      <DisconnectDialog
        open={disconnecting}
        onClose={() => setDisconnecting(false)}
        onDisconnected={() => {
          setDisconnecting(false);
          setStatus((current) => (current ? { ...current, account: null } : current));
          setProblem({
            message: "Google disconnected. You can still sign in by email.",
            tone: "info",
          });
        }}
      />
    </li>
  );
}

function DisconnectDialog({
  open,
  onClose,
  onDisconnected,
}: {
  open: boolean;
  onClose: () => void;
  onDisconnected: () => void;
}) {
  const client = useClient();
  const dialogRef = useRef<WaDialog | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  async function disconnect() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await client.disconnectGoogle();
      setBusy(false);
      onDisconnected();
    } catch (e) {
      setBusy(false);
      // Already gone (another tab): the row just catches up.
      if (e instanceof ApiError && e.status === 404) return onDisconnected();
      setError("Couldn't disconnect Google. Try again.");
    }
  }

  return (
    <wa-dialog
      ref={(element: WaDialog) => {
        dialogRef.current = element;
      }}
      className="dd-dialog"
      label="Disconnect Google?"
      open={open}
      light-dismiss
    >
      <p>You'll still be able to sign in by email.</p>
      <FieldMessage message={error} />
      <div slot="footer" className="dd-dialog-actions">
        <Button ref={cancelRef} variant="outlined" onClick={onClose}>
          Cancel
        </Button>
        <Button
          variant="danger-fill"
          loading={busy}
          loadingLabel="Disconnecting…"
          onClick={() => void disconnect()}
        >
          Disconnect
        </Button>
      </div>
    </wa-dialog>
  );
}
