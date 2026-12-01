import type WaDialog from "@awesome.me/webawesome/dist/components/dialog/dialog.js";
import type WaRadioGroup from "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";
import type WaSelect from "@awesome.me/webawesome/dist/components/select/select.js";
import { type ReactNode, useRef, useState } from "react";
import { useDelayedFlag } from "../hooks/useDelayedFlag";
import { useReducedMotion } from "../hooks/useMediaQuery";
import { useWaEvent } from "../hooks/useWaEvent";
import { formatTime, quarterHourTimes } from "../lib/dates";

/* ── States ───────────────────────────────────────────────────────────── */

export function EmptyState({ icon, children }: { icon?: string; children: ReactNode }) {
  return (
    <div className="tm-empty wa-stack wa-align-items-center wa-gap-m">
      {icon ? <wa-icon name={icon} className="tm-empty-icon"></wa-icon> : null}
      <p className="wa-body-m">{children}</p>
    </div>
  );
}

/** "Couldn't load …" with Try again. Neutral, never red. */
export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <wa-callout variant="neutral" appearance="filled" size="s" role="alert">
      <wa-icon slot="icon" name="circle-info"></wa-icon>
      <div className="wa-split wa-gap-s">
        <span>{message}</span>
        <wa-button size="s" appearance="outlined" variant="neutral" onClick={onRetry}>
          <wa-icon slot="start" name="rotate-right"></wa-icon>
          Try again
        </wa-button>
      </div>
    </wa-callout>
  );
}

/** Skeletons appear only after 300 ms, and don't pulse under reduced motion. */
export function Skeleton({ className }: { className?: string }) {
  const reduced = useReducedMotion();
  return (
    <wa-skeleton
      effect={reduced ? "none" : "pulse"}
      className={className ? `tm-skeleton ${className}` : "tm-skeleton"}
    ></wa-skeleton>
  );
}

export function SkeletonCards({ count = 2, line = false }: { count?: number; line?: boolean }) {
  const show = useDelayedFlag(true);
  if (!show) return <div className="tm-loading-spacer" aria-busy="true" />;
  return (
    <div className="wa-stack wa-gap-l" aria-busy="true">
      <span className="wa-visually-hidden">Loading</span>
      {line ? <Skeleton className="tm-skeleton-line" /> : null}
      {Array.from({ length: count }, (_, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: static placeholders
        <Skeleton key={i} className="tm-skeleton-card" />
      ))}
    </div>
  );
}

export function PageHeader({
  eyebrow,
  title,
  children,
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="tm-page-header wa-stack wa-gap-2xs">
      {eyebrow ? <p className="wa-caption-m tm-quiet">{eyebrow}</p> : null}
      <h1 className="wa-heading-xl">{title}</h1>
      {children}
    </header>
  );
}

/* ── Dialog ───────────────────────────────────────────────────────────── */

/**
 * A wa-dialog driven by React state. `onClose` runs when the dialog asks to
 * close (Escape, the × button); nested components' wa-hide events are
 * ignored. Destructive dialogs keep light-dismiss off (the default).
 */
export function Dialog({
  open,
  label,
  onClose,
  children,
  footer,
  footerStart,
  className,
  onAfterHide,
}: {
  open: boolean;
  label: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  /** Shown at the far start of the footer (e.g. Delete); `footer` stays at the end. */
  footerStart?: ReactNode;
  className?: string;
  /** After the close animation, once WA has restored focus. */
  onAfterHide?: () => void;
}) {
  const [el, setEl] = useState<WaDialog | null>(null);
  useWaEvent(el, "wa-hide", (event) => {
    if (event.target === el) onClose();
  });
  useWaEvent(el, "wa-after-hide", (event) => {
    if (event.target === el) onAfterHide?.();
  });
  return (
    <wa-dialog ref={setEl} open={open} label={label} {...(className ? { className } : {})}>
      {children}
      {footer && footerStart ? (
        <div slot="footer" className="wa-split wa-gap-s">
          {footerStart}
          <div className="wa-cluster wa-gap-s">{footer}</div>
        </div>
      ) : footer ? (
        <div slot="footer" className="wa-cluster wa-gap-s wa-justify-content-end">
          {footer}
        </div>
      ) : null}
    </wa-dialog>
  );
}

/* ── Form controls ────────────────────────────────────────────────────── */

/** A segmented control: wa-radio-group with button radios. */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  size = "m",
  hideLabel = true,
}: {
  label: string;
  value: T | null;
  options: readonly { value: T; label: ReactNode }[];
  onChange: (value: T | null) => void;
  size?: "s" | "m";
  hideLabel?: boolean;
}) {
  return (
    <wa-radio-group
      label={label}
      orientation="horizontal"
      size={size}
      value={value ?? ""}
      className={hideLabel ? "tm-segmented tm-hide-label" : "tm-segmented"}
      onChange={(e) => {
        const next = String((e.target as WaRadioGroup).value ?? "");
        onChange(next === "" ? null : (next as T));
      }}
    >
      {options.map((o) => (
        <wa-radio key={o.value} value={o.value} appearance="button">
          {o.label}
        </wa-radio>
      ))}
    </wa-radio-group>
  );
}

/**
 * Lets a radio group be cleared by clicking the checked option again. The
 * group's own `change` reaches React before the click does, so a click that
 * just changed the value must not also clear it.
 */
export function useDeselectable() {
  const changed = useRef(false);
  return {
    markChanged: () => {
      changed.current = true;
      // Keyboard changes have no click after them: forget the flag once the
      // current event has finished dispatching.
      setTimeout(() => {
        changed.current = false;
      }, 0);
    },
    /** Call from the option's click: true when the click should clear it. */
    clickClears: (checked: boolean) => {
      const justChanged = changed.current;
      changed.current = false;
      return !justChanged && checked;
    },
  };
}

/**
 * Optional chips (radio pattern) that can be cleared by clicking the checked
 * one again (concept: chips are always optional).
 */
export function Chips<T extends string>({
  label,
  value,
  options,
  onChange,
  hideLabel = false,
}: {
  label: string;
  value: T | null;
  options: readonly { value: T; label: string }[];
  onChange: (value: T | null) => void;
  hideLabel?: boolean;
}) {
  const deselect = useDeselectable();
  return (
    <wa-radio-group
      label={label}
      orientation="horizontal"
      size="s"
      value={value ?? ""}
      className={hideLabel ? "tm-chips tm-hide-label" : "tm-chips"}
      onChange={(e) => {
        const next = String((e.target as WaRadioGroup).value ?? "");
        deselect.markChanged();
        if (next !== "") onChange(next as T);
      }}
    >
      {options.map((o) => (
        <wa-radio
          key={o.value}
          value={o.value}
          appearance="button"
          onClick={() => {
            if (deselect.clickClears(value === o.value)) onChange(null);
          }}
          onKeyDown={(e) => {
            if ((e.key === " " || e.key === "Enter") && value === o.value) {
              e.preventDefault();
              onChange(null);
            }
          }}
        >
          {o.label}
        </wa-radio>
      ))}
    </wa-radio-group>
  );
}

const TIMES = quarterHourTimes();

/** "HH:MM" picker in 15-minute steps. */
export function TimeSelect({
  label,
  value,
  onChange,
  disabled = false,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  hint?: string;
}) {
  return (
    <wa-select
      label={label}
      value={value}
      disabled={disabled}
      hint={hint ?? ""}
      className="tm-time-select"
      onChange={(e) => {
        const next = (e.target as WaSelect).value;
        if (typeof next === "string" && next) onChange(next);
      }}
    >
      {TIMES.map((t) => (
        <wa-option key={t} value={t}>
          {formatTime(t)}
        </wa-option>
      ))}
    </wa-select>
  );
}

/** Polite, quiet status text ("Saved"). */
export function Status({ children }: { children: ReactNode }) {
  return (
    <p className="tm-status wa-caption-m" aria-live="polite">
      {children}
    </p>
  );
}
