/**
 * /account: the signed-in page on the login origin (design 3.6). Name, the
 * sign-in methods (email now; Google and passkeys behind their flags), sign
 * out and sign out everywhere, appearance, and where each tool's data lives.
 */
import "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import type WaDialog from "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import { APPS, type App } from "@workspace/accounts/apps";
import { type FormEvent, type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { SessionUser } from "../api";
import { homeHref, PageLayout } from "../components/layout";
import { Button, FieldMessage, Icon, Tag, TextField } from "../components/ui";
import { useClient, useConfig, useDocumentTitle, useSession } from "../hooks";
import { forgetEmail, isDevOrigin, loginPath } from "../lib/destination";

const TOOLS = APPS.filter((app) => app.id !== "home");

/** A tool's own URL on this origin's environment (prod, or its first dev port). */
function toolUrl(app: App): string {
  const port = app.devPorts[0];
  return isDevOrigin() && port !== undefined ? `http://localhost:${port}/` : `${app.origin}/`;
}

export function AccountPage() {
  const session = useSession();
  const navigate = useNavigate();
  useDocumentTitle("Account");

  const signedOut = session.state === "ready" && session.value === null;
  useEffect(() => {
    if (signedOut) {
      navigate(loginPath({ next: "/account", notice: "session-ended" }), { replace: true });
    }
  }, [signedOut, navigate]);

  if (session.state === "error") {
    return (
      <PageLayout>
        <div className="dd-account">
          <h1 className="dd-h1">Something jammed</h1>
          <p className="dd-desc">
            Couldn't load your account. That's on us. Try again in a moment.
          </p>
          <p>
            <Button variant="outlined" onClick={() => window.location.reload()}>
              Reload
            </Button>
          </p>
        </div>
      </PageLayout>
    );
  }

  if (session.state === "loading" || !session.value) {
    return (
      <PageLayout>
        <div className="dd-loading" role="status">
          <wa-spinner aria-label="Loading your account"></wa-spinner>
        </div>
      </PageLayout>
    );
  }

  return <Account user={session.value} onUser={session.set} />;
}

function Section({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="dd-section" aria-labelledby={id}>
      <div className="dd-section-head">
        <h2 id={id} className="dd-h2">
          {title}
        </h2>
        <p className="dd-desc">{description}</p>
      </div>
      {children}
    </section>
  );
}

function Account({ user, onUser }: { user: SessionUser; onUser: (user: SessionUser) => void }) {
  const config = useConfig(null);
  const flags = config.state === "ready" ? config.value : null;
  return (
    <PageLayout>
      <div className="dd-account">
        <a className="dd-back" href={homeHref()}>
          <Icon name="arrow-left" />
          Your drawer
        </a>
        <h1 className="dd-h1">Account</h1>

        <Section title="Profile" description="How you appear in every tool.">
          <NameForm user={user} onUser={onUser} />
          <div className="dd-readonly">
            <span className="dd-label">Email</span>
            <span className="dd-readonly-value">{user.email}</span>
            <span className="dd-hint">This is how you sign in. It can't be changed yet.</span>
          </div>
        </Section>

        <Section title="Sign-in methods" description="Ways to get into your account.">
          <ul className="dd-methods">
            <li className="dd-method">
              <Icon name="envelope" variant="regular" />
              <div className="dd-method-body">
                <span className="dd-method-title">Email link and code</span>
                <span className="dd-method-detail">{user.email}</span>
                <Tag>Always available</Tag>
              </div>
            </li>
            {flags?.google ? (
              <li className="dd-method" data-method="google">
                <img src="/icons/google-g.svg" alt="" width={20} height={20} />
                <div className="dd-method-body">
                  <span className="dd-method-title">Google</span>
                  {/* Linked accounts arrive with M6: connect and disconnect go here. */}
                  <span className="dd-method-detail">Not connected</span>
                </div>
              </li>
            ) : null}
            {flags?.passkeys ? (
              <li className="dd-method" data-method="passkeys">
                <Icon name="key" />
                <div className="dd-method-body">
                  <span className="dd-method-title">Passkeys</span>
                  {/* The passkey list (design 3.7) arrives with M8. */}
                  <span className="dd-method-detail">
                    No passkeys yet. A passkey signs you in with your fingerprint, face or screen
                    lock, without waiting for an email.
                  </span>
                </div>
              </li>
            ) : null}
          </ul>
        </Section>

        <SessionsSection />

        <Section
          title="Appearance"
          description="Applies to Desk Drawer's own pages. Each tool keeps its own setting."
        >
          <SchemeToggle />
        </Section>

        <Section
          title="Your data"
          description="Each tool keeps its own data and has its own export and delete."
        >
          <ul className="dd-links">
            {TOOLS.map((app) => (
              <li key={app.id}>
                <a href={toolUrl(app)}>
                  <span className="dd-dot" style={{ background: app.accent }} aria-hidden="true" />
                  {app.name}
                  <Icon name="arrow-right" />
                </a>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </PageLayout>
  );
}

function NameForm({ user, onUser }: { user: SessionUser; onUser: (user: SessionUser) => void }) {
  const client = useClient();
  const [name, setName] = useState(user.name);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const changed = name.trim() !== user.name;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = name.trim();
    if (!value) return setError("Enter a name, or keep the one you had.");
    if (value.length > 80) return setError("Use at most 80 characters.");
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await client.updateName(value);
      onUser(updated);
      setName(updated.name);
      setSaved(true);
    } catch {
      setError("Couldn't save your name. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="dd-stack dd-stack--tight" noValidate onSubmit={(e) => void onSubmit(e)}>
      <div className="dd-name-form">
        <TextField
          label="Name"
          name="name"
          autoComplete="name"
          maxLength={80}
          value={name}
          error={error}
          onChange={(e) => {
            setName(e.currentTarget.value);
            setSaved(false);
          }}
        />
        {changed ? (
          <Button type="submit" loading={busy} loadingLabel="Saving…">
            Save
          </Button>
        ) : null}
      </div>
      {saved ? (
        <p className="dd-small" role="status">
          Saved. Every tool shows the new name.
        </p>
      ) : null}
    </form>
  );
}

function SessionsSection() {
  const client = useClient();
  const navigate = useNavigate();
  const [busy, setBusy] = useState<"one" | "all" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const dialogRef = useRef<WaDialog | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const onHide = () => setConfirming(false);
    const onShown = () => cancelRef.current?.focus();
    dialog.addEventListener("wa-after-hide", onHide);
    dialog.addEventListener("wa-after-show", onShown);
    return () => {
      dialog.removeEventListener("wa-after-hide", onHide);
      dialog.removeEventListener("wa-after-show", onShown);
    };
  }, []);

  async function signOut(everywhere: boolean) {
    setBusy(everywhere ? "all" : "one");
    setError(null);
    try {
      if (everywhere) await client.signOutEverywhere();
      else await client.signOut();
      forgetEmail();
      navigate(everywhere ? "/signed-out?everywhere=1" : "/signed-out", { replace: true });
    } catch {
      setBusy(null);
      setConfirming(false);
      setError("Couldn't sign out. Check your connection and try again.");
    }
  }

  return (
    <Section title="Sessions" description="Where your account is signed in.">
      <p>
        <Icon name="desktop" /> You're signed in on this device.
      </p>
      <div className="dd-row">
        <Button
          variant="outlined"
          icon={<Icon name="right-from-bracket" />}
          loading={busy === "one"}
          onClick={() => void signOut(false)}
        >
          Sign out
        </Button>
        <Button variant="danger" onClick={() => setConfirming(true)}>
          Sign out everywhere
        </Button>
      </div>
      <p className="dd-small">Signing out here signs you out of every tool in this browser.</p>
      <FieldMessage message={error} />
      <wa-dialog
        ref={(element: WaDialog) => {
          dialogRef.current = element;
        }}
        className="dd-dialog"
        label="Sign out everywhere?"
        open={confirming}
        light-dismiss
      >
        <p>This ends every session on every device, in every tool, including this one.</p>
        <div slot="footer" className="dd-dialog-actions">
          <Button ref={cancelRef} variant="outlined" onClick={() => setConfirming(false)}>
            Cancel
          </Button>
          <Button
            variant="danger-fill"
            loading={busy === "all"}
            loadingLabel="Signing out…"
            onClick={() => void signOut(true)}
          >
            Sign out everywhere
          </Button>
        </div>
      </wa-dialog>
    </Section>
  );
}

const SCHEMES = [
  { value: "system", label: "System", icon: "circle-half-stroke" },
  { value: "light", label: "Light", icon: "sun" },
  { value: "dark", label: "Dark", icon: "moon" },
] as const;

function SchemeToggle() {
  const [scheme, setScheme] = useState<"system" | "light" | "dark">(
    () => window.ddGetScheme?.() ?? "system",
  );
  return (
    <fieldset className="dd-scheme">
      <legend className="dd-visually-hidden">Colour scheme</legend>
      {SCHEMES.map((option) => (
        <label key={option.value}>
          <input
            type="radio"
            name="scheme"
            value={option.value}
            checked={scheme === option.value}
            onChange={() => {
              setScheme(option.value);
              window.ddSetScheme?.(option.value === "system" ? null : option.value);
            }}
          />
          <Icon name={option.icon} />
          {option.label}
        </label>
      ))}
    </fieldset>
  );
}
