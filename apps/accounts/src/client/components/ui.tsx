/**
 * The dd-* building blocks (docs/home/design.md 5.4). Plain HTML with
 * classes from styles/app.css; Web Awesome only for icons and spinners.
 */
import type { App } from "@workspace/accounts/apps";
import {
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  useId,
} from "react";
import { markUrl } from "../lib/destination";

export function Icon({
  name,
  variant = "solid",
  label,
  className,
}: {
  name: string;
  variant?: "solid" | "regular";
  label?: string;
  className?: string;
}) {
  return label ? (
    <wa-icon name={name} variant={variant} label={label} className={className ?? ""}></wa-icon>
  ) : (
    <wa-icon name={name} variant={variant} className={className ?? ""}></wa-icon>
  );
}

type ButtonVariant = "primary" | "outlined" | "plain" | "danger" | "danger-fill";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  /** Shows a spinner in place of the icon; the button stays focusable and ignores clicks. */
  loading?: boolean;
  /** Label while loading ("Sending…"). */
  loadingLabel?: string;
  icon?: ReactNode;
  full?: boolean;
  inline?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = "primary",
  loading = false,
  loadingLabel,
  icon,
  full = false,
  inline = false,
  className,
  children,
  onClick,
  type = "button",
  ...rest
}: ButtonProps) {
  const classes = [
    "dd-btn",
    `dd-btn--${variant}`,
    full ? "dd-btn--full" : "",
    inline ? "dd-btn--inline" : "",
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type={type}
      className={classes}
      aria-busy={loading || undefined}
      onClick={(event) => {
        if (loading || rest["aria-disabled"] === true || rest["aria-disabled"] === "true") {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      {...rest}
    >
      {loading ? <wa-spinner></wa-spinner> : icon}
      {loading && loadingLabel ? loadingLabel : children}
    </button>
  );
}

export function Notice({
  tone = "info",
  icon,
  children,
}: {
  tone?: "info" | "ok" | "danger";
  icon?: string;
  children: ReactNode;
}) {
  const iconName =
    icon ??
    (tone === "danger" ? "triangle-exclamation" : tone === "ok" ? "circle-check" : "circle-info");
  return (
    <div className={`dd-notice dd-notice--${tone}`} role={tone === "danger" ? "alert" : "status"}>
      <Icon name={iconName} />
      <div>{children}</div>
    </div>
  );
}

/** Inline message under a field. Always mounted so each new message is announced. */
export function FieldMessage({
  id,
  message,
  tone = "danger",
}: {
  id?: string;
  message: string | null;
  tone?: "danger" | "info";
}) {
  return (
    <p
      id={id}
      className={`dd-error${tone === "info" ? " dd-error--info" : ""}`}
      role="alert"
      aria-live="assertive"
    >
      {message ? (
        <>
          <Icon name={tone === "danger" ? "triangle-exclamation" : "circle-info"} />
          <span>{message}</span>
        </>
      ) : null}
    </p>
  );
}

export interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: ReactNode;
  error?: string | null;
  ref?: Ref<HTMLInputElement>;
}

/** Label above, input, hint below; an error replaces the hint. */
export function TextField({ label, hint, error, id, className, ...input }: TextFieldProps) {
  const generated = useId();
  const inputId = id ?? generated;
  const hintId = `${inputId}-hint`;
  return (
    <div className={`dd-field ${className ?? ""}`}>
      <label className="dd-label" htmlFor={inputId}>
        {label}
      </label>
      <input
        id={inputId}
        className="dd-input"
        aria-invalid={error ? true : undefined}
        aria-describedby={hint || error ? hintId : undefined}
        {...input}
      />
      {error ? (
        <FieldMessage id={hintId} message={error} />
      ) : hint ? (
        <p id={hintId} className="dd-hint">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/**
 * One real input drawn as six cells (5.4): paste, one-time-code autofill,
 * screen readers and backspace all behave natively.
 */
export function CodeInput({
  value,
  onChange,
  label = "6-digit code",
  hint,
  error,
  errorTone = "danger",
  shake,
  disabled,
  autoFocus,
  ref,
}: {
  value: string;
  onChange: (digits: string) => void;
  label?: string;
  hint?: string;
  error: string | null;
  errorTone?: "danger" | "info";
  /** Changes to replay the wrong-code shake. */
  shake?: number;
  disabled?: boolean;
  autoFocus?: boolean;
  ref?: Ref<HTMLInputElement>;
}) {
  const id = useId();
  const cells = Array.from({ length: 6 }, (_, i) => value[i] ?? "");
  return (
    <div className="dd-field">
      <label className="dd-label" htmlFor={id}>
        {label}
      </label>
      <div
        className="dd-code"
        data-invalid={error && errorTone === "danger" ? "" : undefined}
        data-shake={shake ? "" : undefined}
        key={shake}
      >
        <div className="dd-code-cells" aria-hidden="true">
          {cells.map((digit, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: six fixed cells.
            <span key={i} data-current={i === value.length ? "" : undefined}>
              {digit}
            </span>
          ))}
        </div>
        <input
          ref={ref}
          id={id}
          name="code"
          className="dd-code-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          spellCheck={false}
          value={value}
          disabled={disabled}
          // biome-ignore lint/a11y/noAutofocus: the code is the only thing to do in this state.
          autoFocus={autoFocus}
          aria-invalid={error && errorTone === "danger" ? true : undefined}
          aria-describedby={`${id}-hint ${id}-error`}
          onChange={(event) => onChange(event.currentTarget.value.replace(/\D/g, "").slice(0, 6))}
        />
      </div>
      {hint ? (
        <p id={`${id}-hint`} className="dd-hint">
          {hint}
        </p>
      ) : null}
      <FieldMessage id={`${id}-error`} message={error} tone={errorTone} />
    </div>
  );
}

export function OrDivider() {
  return (
    <div className="dd-or">
      <hr className="dd-visually-hidden" />
      <span>or</span>
    </div>
  );
}

export function Tag({ children, brass = false }: { children: ReactNode; brass?: boolean }) {
  return <span className={`dd-tag${brass ? " dd-tag--brass" : ""}`}>{children}</span>;
}

/** A tool's mark and name in a neutral chip. Values from the registry only. */
export function ToolChip({ app }: { app: App }) {
  return (
    <span className={`dd-chip dd-chip--${app.id}`}>
      <img src={markUrl(app)} alt="" width={20} height={20} />
      {app.name}
    </span>
  );
}

export function ToolMark({ app, size = 56 }: { app: App; size?: number }) {
  return (
    <img
      className={`dd-tool-mark dd-tool-mark--${app.id}`}
      src={markUrl(app)}
      alt=""
      width={size}
      height={size}
    />
  );
}
