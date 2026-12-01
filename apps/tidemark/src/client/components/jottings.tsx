/**
 * Jottings: short notes made during the day, as things happen. Captured on
 * Today only (a quiet "Jot something down" control, or the /jot link),
 * listed on Today and the day view, and shown read-only above the evening
 * questions. Saving never calls the coach. Offline, a jotting is kept on the
 * device under its own id and synced later (sync.ts).
 */

import type WaButton from "@awesome.me/webawesome/dist/components/button/button.js";
import type WaSwitch from "@awesome.me/webawesome/dist/components/switch/switch.js";
import type WaTextarea from "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import { useQueryClient } from "@tanstack/react-query";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Link, useLocation, useNavigate } from "react-router";
import type { JottingDto, TodayDto } from "../../shared/api";
import { localDate } from "../../shared/dates";
import { LIMITS } from "../../shared/domain";
import { useDesktop } from "../hooks/useMediaQuery";
import { formatShortDate, formatTime } from "../lib/dates";
import {
  isJottingEditable,
  type JotErrorKind,
  type JottingView,
  jotErrorKind,
  jottingDateTime,
  mergePending,
  needsSupport,
  newJottingDraft,
  visibleJottings,
} from "../lib/jottings";
import { drafts, jottingDraftKey, type LocalDraft } from "../lib/local-drafts";
import {
  invalidateAfterJotting,
  keys,
  useDeleteJotting,
  useMeData,
  usePatchJotting,
  useSaveJotting,
} from "../lib/queries";
import { syncLocalDrafts } from "../lib/sync";
import { showCounter } from "../lib/write-steps";
import { paths } from "../paths";
import { SupportCard } from "./coach";
import { Dialog, Status } from "./ui";

/** Jottings are not an entry type: neutral, with their own icon. */
export const JOTTING_META = {
  label: "Jotting",
  icon: "pen-to-square",
  variant: "regular",
} as const;

/** wa-dialog focuses the element carrying `autofocus` when it opens. */
const AUTOFOCUS = { autofocus: true } as Record<never, never>;

export const OFFLINE_COPY = "Saved on this device. It will sync when you're back online.";
const CAP_LINE = "That's as many jottings as one day holds.";

type StatusMessage = { icon: string; text: string } | null;
type JotOutcome = "saved" | "offline" | "deleted" | "gone" | "failed";

const OUTCOME_STATUS: Record<JotOutcome, NonNullable<StatusMessage>> = {
  saved: { icon: "check", text: "Saved" },
  offline: { icon: "cloud-arrow-up", text: OFFLINE_COPY },
  deleted: { icon: "check", text: "Deleted." },
  gone: { icon: "circle-info", text: "That jotting was already deleted." },
  failed: {
    icon: "circle-info",
    text: "Couldn't save that jotting just now. Your text is still in Jot something down.",
  },
};

function StatusLine({ status }: { status: StatusMessage }) {
  return (
    <Status>
      {status ? (
        <>
          <wa-icon name={status.icon}></wa-icon>
          <span>{status.text}</span>
        </>
      ) : null}
    </Status>
  );
}

/** The day's jottings from the server, with this device's unsynced ones merged in. */
export function useMergedJottings(server: readonly JottingDto[], date: string): JottingView[] {
  const { user } = useMeData();
  const version = useSyncExternalStore(drafts.subscribe, drafts.version, drafts.version);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` changes whenever the drafts do.
  return useMemo(
    () => mergePending(server, drafts.all(user.id), date),
    [server, date, user.id, version],
  );
}

/* ── List and rows ────────────────────────────────────────────────────── */

type Variant = "today" | "day" | "compact";

function JottingRow({
  jotting: j,
  variant,
  editable,
  showPrivate,
  fresh,
  onAction,
}: {
  jotting: JottingView;
  variant: Variant;
  editable: boolean;
  showPrivate: boolean;
  fresh: boolean;
  onAction?: ((j: JottingView) => void) | undefined;
}) {
  const time = formatTime(j.localTime);
  if (variant === "compact") {
    return (
      <li className="tm-jot-row tm-jot-row-compact">
        <time className="tm-jot-time wa-caption-m tm-quiet" dateTime={jottingDateTime(j)}>
          {time}
        </time>
        <p className="tm-jot-text wa-body-s">{j.text}</p>
      </li>
    );
  }
  const meta = [showPrivate && j.private ? "Kept from the coach" : null].filter(
    (m): m is string => m !== null,
  );
  return (
    <li className={`tm-jot-row${fresh ? " tm-fade-in" : ""}`} data-jotting-id={j.id}>
      <time className="tm-jot-time wa-caption-m tm-quiet" dateTime={jottingDateTime(j)}>
        {time}
      </time>
      <div className="wa-stack wa-gap-3xs tm-jot-body">
        <p className={`tm-jot-text${variant === "today" ? " tm-clamp-3" : ""}`}>{j.text}</p>
        {meta.length > 0 || j.pending ? (
          <p className="wa-caption-s tm-quiet tm-jot-meta">
            {meta.join(" · ")}
            {meta.length > 0 && j.pending ? " · " : null}
            {j.pending ? (
              <span className="tm-jot-pending">
                <wa-icon name="cloud-arrow-up"></wa-icon>
                On this device
              </span>
            ) : null}
          </p>
        ) : null}
      </div>
      {onAction ? (
        <wa-button
          appearance="plain"
          variant="neutral"
          size="s"
          className="tm-jot-action"
          onClick={() => onAction(j)}
        >
          {editable ? (
            <wa-icon name="pen" label={`Edit jotting from ${time}`}></wa-icon>
          ) : (
            <wa-icon
              name="trash-can"
              variant="regular"
              label={`Delete jotting from ${time}`}
            ></wa-icon>
          )}
        </wa-button>
      ) : null}
    </li>
  );
}

export function JottingList({
  items,
  variant,
  today,
  onAction,
  id,
}: {
  items: readonly JottingView[];
  variant: Variant;
  /** The current journal date, for the editing window. */
  today: string;
  onAction?: (j: JottingView) => void;
  id?: string;
}) {
  const { coach } = useMeData();
  // Rows that weren't there when the list first rendered fade in.
  const initial = useRef<Set<string> | null>(null);
  if (initial.current === null) initial.current = new Set(items.map((j) => j.id));
  return (
    <ol className={`tm-jot-list tm-jot-list-${variant}`} {...(id ? { id } : {})}>
      {items.map((j) => (
        <JottingRow
          key={j.id}
          jotting={j}
          variant={variant}
          editable={isJottingEditable(j.date, today)}
          showPrivate={coach.configured}
          fresh={!initial.current?.has(j.id)}
          onAction={onAction}
        />
      ))}
    </ol>
  );
}

/* ── Composer ─────────────────────────────────────────────────────────── */

type Mode = "form" | "confirmDelete" | "support";

/** The new-jotting text lives with the caller, so closing without saving keeps it. */
export interface NewJotting {
  id: string;
  text: string;
  private: boolean;
  setText: (text: string) => void;
  setPrivate: (value: boolean) => void;
}

function JotComposer({
  open,
  session,
  target,
  today,
  newJotting,
  onClose,
  onAfterHide,
  onDone,
}: {
  open: boolean;
  /** Changes every time the composer opens; resets its state. */
  session: number;
  /** The jotting being edited or deleted; null for a new one. */
  target: JottingView | null;
  today: string;
  newJotting: NewJotting | null;
  onClose: () => void;
  onAfterHide: () => void;
  onDone: (outcome: JotOutcome) => void;
}) {
  const me = useMeData();
  const qc = useQueryClient();
  const save = useSaveJotting();
  const patch = usePatchJotting();
  const remove = useDeleteJotting();
  const readOnly = target !== null && !isJottingEditable(target.date, today);

  const [seen, setSeen] = useState(-1);
  const [mode, setMode] = useState<Mode>("form");
  const [editText, setEditText] = useState("");
  const [editPrivate, setEditPrivate] = useState(false);
  const [error, setError] = useState<JotErrorKind | null>(null);
  const [emptyHint, setEmptyHint] = useState(false);
  const [busy, setBusy] = useState(false);
  // Reset for each opening, during render, so the dialog shows the right
  // content (and autofocus target) the moment it opens.
  if (open && seen !== session) {
    setSeen(session);
    setMode(readOnly ? "confirmDelete" : "form");
    setEditText(target?.text ?? "");
    setEditPrivate(target?.private ?? false);
    setError(null);
    setEmptyHint(false);
    setBusy(false);
  }

  const text = target ? editText : (newJotting?.text ?? "");
  const priv = target ? editPrivate : (newJotting?.private ?? false);
  const setText = (v: string) => (target ? setEditText(v) : newJotting?.setText(v));
  const setPriv = (v: boolean) => (target ? setEditPrivate(v) : newJotting?.setPrivate(v));

  const cancelRef = useRef<WaButton | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const fieldRef = useRef<WaTextarea | null>(null);
  // Focus follows the mode: the text, Cancel in the delete confirm, or the
  // support card's heading. wa-dialog's own autofocus only runs when show()
  // is called, not when it opens on its first render (the /jot case), so
  // this doesn't rely on it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: refocus on each opening too.
  useEffect(() => {
    if (!open) return;
    // A frame later: a fresh wa-card, wa-button or wa-textarea renders its
    // content only after its first update, and can't take focus before that.
    const frame = requestAnimationFrame(() => {
      if (mode === "confirmDelete") cancelRef.current?.focus();
      else if (mode === "support") headingRef.current?.focus();
      else fieldRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [mode, open, session]);
  /** wa-dialog focuses the light-DOM element with an `autofocus` attribute when it opens. */
  const autofocusField = (el: WaTextarea | null) => {
    fieldRef.current = el;
    el?.setAttribute("autofocus", "");
  };

  // Whether the dialog is still open when a slow save comes back.
  const openRef = useRef(open);
  openRef.current = open;

  /**
   * Keeps a jotting change on this device for sync.ts. If the browser thinks
   * it is online (a lost response rather than no network), sync right away
   * instead of waiting for the next "online" event.
   */
  const keepOnDevice = (draft: Extract<LocalDraft, { kind: "jotting" | "jottingDelete" }>) => {
    drafts.put(draft);
    // Today may still show yesterday (a tab left open across 04:00).
    if (draft.date !== today) void qc.invalidateQueries({ queryKey: keys.today });
    if (navigator.onLine) void syncLocalDrafts(qc, me.user.id);
  };

  const finish = (outcome: JotOutcome, support: boolean) => {
    onDone(outcome);
    if (support) setMode("support");
    else onClose();
  };

  const gone = () => {
    if (target) invalidateAfterJotting(qc, target, true);
    onDone("gone");
    onClose();
  };

  async function submit() {
    const trimmed = text.trim();
    if (!trimmed) {
      setEmptyHint(true);
      return;
    }
    setEmptyHint(false);
    setError(null);
    setBusy(true);
    try {
      if (!target && newJotting) {
        try {
          // A retry after a create that landed (but whose response was lost)
          // reconciles edited text with a PATCH (queries.ts createJotting).
          const saved = await save.mutateAsync({
            id: newJotting.id,
            text: trimmed,
            private: priv,
          });
          finish("saved", needsSupport(trimmed, saved.safetyBackstop));
        } catch (e) {
          const kind = jotErrorKind(e, navigator.onLine);
          if (kind !== "offline") throw e;
          keepOnDevice(
            newJottingDraft(me.user.id, newJotting.id, trimmed, priv, me.settings.timeZone),
          );
          finish("offline", needsSupport(trimmed, false));
        }
      } else if (target?.pending) {
        const key = jottingDraftKey(me.user.id, target.id);
        const local = drafts.get(key);
        if (local?.kind === "jotting") {
          keepOnDevice({ ...local, input: { text: trimmed, private: priv }, savedAt: Date.now() });
          finish("offline", needsSupport(trimmed, false));
        } else {
          // It synced meanwhile: edit the server copy.
          const saved = await patch.mutateAsync({ id: target.id, text: trimmed, private: priv });
          finish("saved", needsSupport(trimmed, saved.safetyBackstop));
        }
      } else if (target) {
        const saved = await patch.mutateAsync({ id: target.id, text: trimmed, private: priv });
        finish("saved", needsSupport(trimmed, saved.safetyBackstop));
      }
    } catch (e) {
      const kind = jotErrorKind(e, navigator.onLine);
      if (kind === "gone") gone();
      else {
        setError(kind === "offline" ? "other" : kind);
        // Closed while the save was in flight: say so where they'll see it.
        // A new jotting's text is still in the composer.
        if (!openRef.current && !target) onDone("failed");
      }
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!target) return;
    setError(null);
    setBusy(true);
    try {
      const key = jottingDraftKey(me.user.id, target.id);
      if (target.pending && drafts.get(key)) {
        drafts.remove(key);
        // Its create may already have reached the server (a lost response):
        // sync.ts deletes it there too (a 404 counts as done).
        keepOnDevice({
          kind: "jottingDelete",
          userId: me.user.id,
          id: target.id,
          date: target.date,
          savedAt: Date.now(),
        });
      } else {
        await remove.mutateAsync({ id: target.id, date: target.date });
      }
      onDone("deleted");
      onClose();
    } catch (e) {
      if (jotErrorKind(e, navigator.onLine) === "gone") gone();
      else setError("other");
    } finally {
      setBusy(false);
    }
  }

  const time = target ? formatTime(target.localTime) : "";
  const label =
    mode === "support"
      ? "Saved"
      : mode === "confirmDelete"
        ? "Delete jotting"
        : target
          ? "Edit jotting"
          : "Jot something down";
  const blocked = error === "cap" || error === "too_old";

  let body: ReactNode;
  let footer: ReactNode;
  let footerStart: ReactNode = null;
  const retryCallout = (message: string, retry: () => void) => (
    <wa-callout variant="warning" appearance="filled" size="s" role="alert">
      <wa-icon slot="icon" name="cloud-arrow-up"></wa-icon>
      <div className="wa-split wa-gap-s">
        <span>{message}</span>
        <wa-button size="s" appearance="outlined" variant="neutral" onClick={retry}>
          <wa-icon slot="start" name="rotate-right"></wa-icon>
          Retry
        </wa-button>
      </div>
    </wa-callout>
  );

  if (mode === "support") {
    body = (
      <div className="wa-stack wa-gap-m">
        <p className="tm-jot-saved wa-caption-m">
          <wa-icon name="check"></wa-icon>
          <span>Saved</span>
        </p>
        <SupportCard headingRef={headingRef} />
        <Link to={paths.support()} onClick={onClose}>
          Need to talk to someone?
        </Link>
      </div>
    );
    footer = (
      <wa-button variant="brand" appearance="accent" onClick={onClose}>
        Close
      </wa-button>
    );
  } else if (mode === "confirmDelete") {
    body = (
      <div className="wa-stack wa-gap-m">
        <p>
          Delete this jotting? This can't be undone.
          {target?.pending ? null : " Any coach note that drew on it is removed too."}
        </p>
        <blockquote className="tm-jot-quote wa-body-s">{target?.text}</blockquote>
        {error ? retryCallout("Couldn't delete just now.", () => void confirmDelete()) : null}
      </div>
    );
    footer = (
      <>
        <wa-button
          ref={(el: WaButton) => {
            cancelRef.current = el;
          }}
          appearance="plain"
          variant="neutral"
          {...AUTOFOCUS}
          onClick={() => (readOnly ? onClose() : setMode("form"))}
        >
          Cancel
        </wa-button>
        <wa-button
          variant="danger"
          appearance="accent"
          loading={busy}
          onClick={() => void confirmDelete()}
        >
          Delete
        </wa-button>
      </>
    );
  } else {
    body = (
      <div className="wa-stack wa-gap-m">
        {target ? <p className="wa-caption-m tm-quiet">Jotted at {time}</p> : null}
        <wa-textarea
          label="Your jotting"
          placeholder="How's it going right now? A thought, a feeling, something that happened."
          value={text}
          maxlength={LIMITS.jottingMax}
          rows={4}
          resize="auto"
          appearance="outlined"
          with-count={showCounter(text.length, LIMITS.jottingMax)}
          className="tm-jot-field tm-hide-label"
          // wa-textarea takes `autofocus` as a property, which wa-dialog can't see.
          ref={autofocusField}
          onInput={(e) => {
            setText((e.target as WaTextarea).value ?? "");
            setEmptyHint(false);
          }}
          onKeyDown={(e: KeyboardEvent<WaTextarea> | globalThis.KeyboardEvent) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              if (!blocked && !busy) void submit();
            }
          }}
        ></wa-textarea>
        {me.coach.configured ? (
          <wa-switch
            size="s"
            checked={priv}
            hint="The coach won't see this jotting, now or later."
            onChange={(e) => setPriv((e.target as WaSwitch).checked)}
          >
            Keep from the coach
          </wa-switch>
        ) : null}
        {emptyHint ? (
          <p className="wa-caption-m tm-jot-empty" role="status">
            {target ? "Write a few words, or use Delete to remove it." : "Write a few words first."}
          </p>
        ) : null}
        {error === "cap" ? (
          <wa-callout variant="neutral" appearance="filled" size="s" role="alert">
            <wa-icon slot="icon" name="circle-info"></wa-icon>
            {CAP_LINE} Your text is still here if you'd like to copy it into this evening's
            reflection.
          </wa-callout>
        ) : error === "too_old" ? (
          <wa-callout variant="neutral" appearance="filled" size="s" role="alert">
            <wa-icon slot="icon" name="circle-info"></wa-icon>
            Jottings older than a week are kept as written.
          </wa-callout>
        ) : error ? (
          retryCallout("Couldn't save just now. Your text is still here.", () => void submit())
        ) : null}
      </div>
    );
    footer = (
      <>
        <wa-button appearance="plain" variant="neutral" onClick={onClose}>
          {error === "cap" ? "Close" : "Cancel"}
        </wa-button>
        {blocked ? null : (
          <wa-button
            variant="brand"
            appearance="accent"
            loading={busy}
            onClick={() => void submit()}
          >
            Save
          </wa-button>
        )}
      </>
    );
    if (target) {
      footerStart = (
        <wa-button appearance="plain" variant="neutral" onClick={() => setMode("confirmDelete")}>
          <wa-icon slot="start" name="trash-can" variant="regular"></wa-icon>
          Delete
        </wa-button>
      );
    }
  }

  return (
    <Dialog
      open={open}
      label={label}
      className="tm-jot-dialog"
      onClose={onClose}
      onAfterHide={onAfterHide}
      footer={footer}
      footerStart={footerStart}
    >
      {body}
    </Dialog>
  );
}

/** Opening, closing and status for a composer that lives next to a list. */
function useComposer() {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  const [target, setTarget] = useState<JottingView | null>(null);
  const [status, setStatus] = useState<StatusMessage>(null);
  return {
    open,
    session,
    target,
    status,
    setStatus,
    show(next: JottingView | null) {
      setStatus(null);
      setTarget(next);
      setSession((s) => s + 1);
      setOpen(true);
    },
    close: () => setOpen(false),
  };
}

/* ── Today ────────────────────────────────────────────────────────────── */

/** Under the intention on Today: the day's jottings and the "Jot something down" control. */
export function JottingsToday({ today }: { today: TodayDto }) {
  const items = useMergedJottings(today.jottings, today.date);
  const composer = useComposer();
  const [expanded, setExpanded] = useState(false);
  const { shown, hidden } = visibleJottings(items, expanded);

  const [text, setText] = useState("");
  const [priv, setPriv] = useState(false);
  const [newId, setNewId] = useState(() => crypto.randomUUID());
  const newJotting: NewJotting = {
    id: newId,
    text,
    private: priv,
    setText,
    setPrivate: setPriv,
  };

  const triggerRef = useRef<WaButton | null>(null);
  const focusTriggerAfterClose = useRef(false);
  const atCap = items.length >= LIMITS.jottingsPerDay;

  // /jot lands here with route state: open the composer once, then forget it
  // so a reload or Back doesn't reopen it.
  const location = useLocation();
  const navigate = useNavigate();
  const jotRequested = (location.state as { jot?: unknown } | null)?.jot === true;
  // biome-ignore lint/correctness/useExhaustiveDependencies: run once per /jot arrival.
  useEffect(() => {
    if (!jotRequested) return;
    // At the day's cap there's nothing to open: the quiet line says why.
    if (!atCap) {
      focusTriggerAfterClose.current = true;
      composer.show(null);
    }
    navigate(location.pathname, { replace: true, state: null });
  }, [jotRequested]);
  const eveningDone = today.evening?.status === "done";
  const listId = "jottings-today-list";

  return (
    <section
      className="tm-jottings wa-stack wa-gap-s"
      {...(items.length > 0
        ? { "aria-labelledby": "jottings-heading" }
        : { "aria-label": "Jottings" })}
    >
      {items.length > 0 ? (
        <h2 id="jottings-heading" className="wa-caption-m tm-quiet">
          Jotted today
        </h2>
      ) : null}
      {items.length > 3 ? (
        <div>
          {/* A native button (WA's native styles): wa-button doesn't pass aria-expanded on. */}
          <button
            type="button"
            className="wa-plain wa-neutral wa-size-s"
            aria-expanded={expanded}
            aria-controls={listId}
            onClick={() => setExpanded((e) => !e)}
          >
            {expanded ? "Show fewer" : `Show ${hidden} earlier`}
          </button>
        </div>
      ) : null}
      {/* Always mounted (empty when there are none), so even the day's first
          jotting fades in as new. */}
      <JottingList
        id={listId}
        items={shown}
        variant="today"
        today={today.date}
        onAction={(j) => composer.show(j)}
      />
      <div className="wa-cluster wa-gap-s tm-jot-trigger-row">
        {atCap ? (
          <p className="wa-body-s tm-quiet">
            {CAP_LINE}
            {eveningDone ? null : " Your evening reflection is still open."}
          </p>
        ) : (
          <wa-button
            ref={(el: WaButton) => {
              triggerRef.current = el;
            }}
            variant="neutral"
            appearance="outlined"
            size="m"
            onClick={() => composer.show(null)}
          >
            <wa-icon slot="start" name={JOTTING_META.icon} variant={JOTTING_META.variant}></wa-icon>
            Jot something down
          </wa-button>
        )}
        <StatusLine status={composer.status} />
      </div>
      <JotComposer
        open={composer.open}
        session={composer.session}
        target={composer.target}
        today={today.date}
        newJotting={newJotting}
        onClose={composer.close}
        onAfterHide={() => {
          if (focusTriggerAfterClose.current) {
            focusTriggerAfterClose.current = false;
            triggerRef.current?.focus();
          }
        }}
        onDone={(outcome) => {
          composer.setStatus(OUTCOME_STATUS[outcome]);
          if (!composer.target && (outcome === "saved" || outcome === "offline")) {
            // The id belongs to the saved jotting now; the next one gets a new one.
            setNewId(crypto.randomUUID());
            setText("");
            setPriv(false);
          }
          if (outcome === "deleted" || outcome === "gone") focusTriggerAfterClose.current = true;
        }}
      />
    </section>
  );
}

/* ── Day view ─────────────────────────────────────────────────────────── */

/** The day view's "Jottings": every one, unclamped, each editable or deletable. */
export function JottingsSection({ date, jottings }: { date: string; jottings: JottingDto[] }) {
  const { settings } = useMeData();
  const items = useMergedJottings(jottings, date);
  const composer = useComposer();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const focusHeadingAfterClose = useRef(false);
  const today = localDate(Date.now(), settings.timeZone);
  if (items.length === 0 && !composer.status) return null;
  const anyReadOnly = items.some((j) => !isJottingEditable(j.date, today));
  return (
    <section className="tm-jottings wa-stack wa-gap-s" aria-labelledby="day-jottings-heading">
      <h2
        id="day-jottings-heading"
        ref={headingRef}
        tabIndex={-1}
        className="wa-caption-m tm-quiet"
      >
        Jottings
      </h2>
      {items.length > 0 ? (
        <JottingList items={items} variant="day" today={today} onAction={(j) => composer.show(j)} />
      ) : null}
      {anyReadOnly ? (
        <p className="wa-caption-m tm-quiet">
          Jottings older than a week are kept as written. You can still delete them.
        </p>
      ) : null}
      <StatusLine status={composer.status} />
      <JotComposer
        open={composer.open}
        session={composer.session}
        target={composer.target}
        today={today}
        newJotting={null}
        onClose={composer.close}
        onAfterHide={() => {
          if (focusHeadingAfterClose.current) {
            focusHeadingAfterClose.current = false;
            headingRef.current?.focus();
          }
        }}
        onDone={(outcome) => {
          composer.setStatus(OUTCOME_STATUS[outcome]);
          if (outcome === "deleted" || outcome === "gone") focusHeadingAfterClose.current = true;
        }}
      />
    </section>
  );
}

/* ── Evening write screen ─────────────────────────────────────────────── */

/** "Earlier today you jotted": read-only, collapsed on phones (pre-read rule). */
export function EarlierJottings({
  jottings,
  date,
  today,
}: {
  jottings: JottingDto[];
  date: string;
  today: string;
}) {
  const desktop = useDesktop();
  const items = useMergedJottings(jottings, date);
  if (items.length === 0) return null;
  return (
    <wa-details
      appearance="filled"
      open={desktop}
      summary={date === today ? "Earlier today you jotted" : "That day you jotted"}
      className="tm-preread tm-earlier-jots"
    >
      <JottingList items={items} variant="compact" today={today} />
    </wa-details>
  );
}

/* ── Journal search ───────────────────────────────────────────────────── */

/** A jotting in search results: links to its day. */
export function JottingResultCard({ jotting }: { jotting: JottingDto }) {
  return (
    <Link to={paths.day(jotting.date)} className="tm-card-link">
      <wa-card appearance="outlined" className="tm-entry-card tm-jot-card">
        <div slot="header" className="tm-type-label">
          <wa-icon name={JOTTING_META.icon} variant={JOTTING_META.variant}></wa-icon>
          <span>
            {JOTTING_META.label}
            <span className="tm-quiet">
              {" "}
              · {formatShortDate(jotting.date)} · {formatTime(jotting.localTime)}
            </span>
          </span>
        </div>
        <p className="tm-jot-text tm-clamp-3">{jotting.text}</p>
      </wa-card>
    </Link>
  );
}
