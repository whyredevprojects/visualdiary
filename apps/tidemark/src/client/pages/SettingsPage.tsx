import type WaRadioGroup from "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";
import type WaSwitch from "@awesome.me/webawesome/dist/components/switch/switch.js";
import type WaTextarea from "@awesome.me/webawesome/dist/components/textarea/textarea.js";
import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import type { SettingsDto } from "../../shared/api";
import {
  COACH_TIERS,
  COACH_TOUCHPOINTS,
  type CoachTier,
  LIMITS,
  NUDGE_KINDS,
  type NudgeKind,
} from "../../shared/domain";
import type { UpdateSettingsInput } from "../../shared/schemas";
import { PushUnavailable, usePushState } from "../components/PushControls";
import {
  CoachKeyExplainer,
  CoachKeyForm,
  TimeZoneSelect,
  WorkingDaysField,
} from "../components/settings-fields";
import { Dialog, PageHeader, Segmented, TimeSelect } from "../components/ui";
import { useLocalFlag } from "../hooks/useLocalFlag";
import { ApiError } from "../lib/api";
import { authClient } from "../lib/auth-client";
import { coachPausedCopy, formatCents, TIER_COPY, TOUCHPOINT_COPY } from "../lib/coach-copy";
import { addDays, formatLongDate } from "../lib/dates";
import { drafts } from "../lib/local-drafts";
import { forgetThisDeviceOnSignOut } from "../lib/push";
import {
  useDeleteAllData,
  useDeleteCoachData,
  useMeData,
  usePushDevices,
  useRemoveCoachKey,
  useRemoveDevice,
  useSendTestPush,
  useToday,
  useUpdateCoachSettings,
  useUpdateSettings,
} from "../lib/queries";
import { showToast } from "../lib/toast";
import { paths } from "../paths";
import { newPassword } from "./AuthPages";

/** Focus Cancel first in confirmation dialogs (wa-dialog honours autofocus). */
const AUTOFOCUS = { autofocus: true } as Record<never, never>;

type SectionId = "nudges" | "reviews" | "time" | "coach" | "data" | "account";

function Section({
  id,
  title,
  status,
  children,
}: {
  id: SectionId;
  title: string;
  status?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className="tm-settings-section wa-stack wa-gap-l"
      aria-labelledby={`${id}-title`}
    >
      <div className="wa-split wa-align-items-baseline">
        <h2 id={`${id}-title`} className="wa-heading-m">
          {title}
        </h2>
        <span className="wa-caption-m tm-quiet" aria-live="polite">
          {status}
        </span>
      </div>
      {children}
    </section>
  );
}

const NUDGE_LABELS: Record<NudgeKind, { label: string; hint: string }> = {
  morning: { label: "Morning", hint: "On working days." },
  evening: { label: "Evening", hint: "On working days." },
  weekly: {
    label: "Weekly review",
    hint: "On the last working day of the week. Review nudges go out at noon at the earliest.",
  },
  monthly: {
    label: "Monthly review",
    hint: "On the last working day of the month. Review nudges go out at noon at the earliest.",
  },
};

export function SettingsPage() {
  const me = useMeData();
  const location = useLocation();
  const update = useUpdateSettings();
  const [lastSection, setLastSection] = useState<SectionId | null>(null);
  const [hintDismissed, dismissHint] = useLocalFlag("coach-hint-settings");

  useEffect(() => {
    const id = location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, [location.hash]);

  const save = (section: SectionId, patch: UpdateSettingsInput) => {
    setLastSection(section);
    update.mutate(patch);
  };
  const statusFor = (section: SectionId) =>
    lastSection !== section
      ? null
      : update.isPending
        ? "Saving…"
        : update.isError
          ? "Couldn't save. Try again."
          : update.isSuccess
            ? "Saved"
            : null;

  return (
    <div className="wa-stack wa-gap-2xl">
      <PageHeader title="Settings" />
      {!me.coach.configured && !hintDismissed ? (
        <p className="wa-body-s tm-quiet wa-split wa-gap-xs tm-hint">
          <span>
            Want a second perspective? You can add an <a href="#coach">AI coach</a> below.
          </span>
          <wa-button size="s" appearance="plain" variant="neutral" onClick={dismissHint}>
            <wa-icon name="xmark" label="Dismiss"></wa-icon>
          </wa-button>
        </p>
      ) : null}
      <NudgesSection
        settings={me.settings}
        save={(p) => save("nudges", p)}
        status={statusFor("nudges")}
      />
      <wa-divider></wa-divider>
      <Section id="reviews" title="Reviews" status={statusFor("reviews")}>
        <p className="wa-caption-m tm-quiet">
          The longer look back at a week or month. Past reviews stay in your Journal either way.
        </p>
        <wa-switch
          checked={me.settings.reviewsOnToday.week}
          hint="Shows the open weekly review on Today. Its nudge is under Nudges."
          onChange={(e) =>
            save("reviews", { reviewsOnToday: { week: (e.target as WaSwitch).checked } })
          }
        >
          Show the weekly review on Today
        </wa-switch>
        <wa-switch
          checked={me.settings.reviewsOnToday.month}
          hint="Shows the open monthly review on Today. Its nudge is under Nudges."
          onChange={(e) =>
            save("reviews", { reviewsOnToday: { month: (e.target as WaSwitch).checked } })
          }
        >
          Show the monthly review on Today
        </wa-switch>
      </Section>
      <wa-divider></wa-divider>
      <Section id="time" title="Time and working days" status={statusFor("time")}>
        <WorkingDaysField
          value={me.settings.workingDays}
          onChange={(workingDays) => save("time", { workingDays })}
        />
        <TimeZoneSelect
          value={me.settings.timeZone}
          onChange={(timeZone) => save("time", { timeZone })}
        />
        <p className="wa-caption-m tm-quiet">
          The day rolls over at 4:00, so late-night writing counts for the day before.
        </p>
      </Section>
      <wa-divider></wa-divider>
      <CoachSection />
      <wa-divider></wa-divider>
      <DataSection />
      <wa-divider></wa-divider>
      <AccountSection />
    </div>
  );
}

/* ── Nudges ───────────────────────────────────────────────────────────── */

function NudgesSection({
  settings,
  save,
  status,
}: {
  settings: SettingsDto;
  save: (patch: UpdateSettingsInput) => void;
  status: ReactNode;
}) {
  const push = usePushState();
  const devices = usePushDevices();
  const removeDevice = useRemoveDevice();
  const sendTest = useSendTestPush();
  const today = useToday();
  const [pauseOpen, setPauseOpen] = useState(false);
  const [pauseMode, setPauseMode] = useState<"week" | "date">("week");
  const [pauseDate, setPauseDate] = useState("");
  const todayDate = today.data?.date ?? new Date().toISOString().slice(0, 10);
  const paused = settings.pausedUntil !== null && settings.pausedUntil >= todayDate;

  function confirmPause() {
    const until = pauseMode === "week" ? addDays(todayDate, 6) : pauseDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(until) || until < todayDate) return;
    save({ pausedUntil: until });
    setPauseOpen(false);
  }

  return (
    <Section id="nudges" title="Nudges" status={status}>
      <div className="wa-stack wa-gap-m">
        <PushUnavailable support={push.support} />
        {push.support === "supported" && !push.checking ? (
          push.endpoint ? (
            <div className="wa-cluster wa-gap-s">
              <span className="wa-cluster wa-gap-xs">
                <wa-icon name="bell" variant="regular"></wa-icon> Nudges are on for this device.
              </span>
              <wa-button
                size="s"
                appearance="plain"
                variant="neutral"
                loading={push.busy}
                onClick={() => void push.disable()}
              >
                Turn off on this device
              </wa-button>
            </div>
          ) : (
            <div>
              <wa-button
                appearance="outlined"
                variant="brand"
                loading={push.busy}
                onClick={() => void push.enable()}
              >
                <wa-icon slot="start" name="bell" variant="regular"></wa-icon>
                Turn on nudges on this device
              </wa-button>
            </div>
          )
        ) : null}
        {push.problem ? <p className="wa-body-s">{push.problem}</p> : null}
        {devices.data && devices.data.length > 0 ? (
          <div className="wa-stack wa-gap-xs">
            <h3 className="tm-field-label">Devices that get nudges</h3>
            <ul className="tm-device-list wa-list-plain">
              {devices.data.map((d) => {
                const current = d.endpoint === push.endpoint;
                return (
                  <li key={d.id} className="wa-split wa-gap-s">
                    <span>
                      {d.label}
                      {current ? <span className="tm-quiet"> · this device</span> : null}
                    </span>
                    {current ? null : (
                      <wa-button
                        size="s"
                        appearance="plain"
                        variant="neutral"
                        loading={removeDevice.isPending && removeDevice.variables === d.endpoint}
                        onClick={() => removeDevice.mutate(d.endpoint)}
                      >
                        Remove
                      </wa-button>
                    )}
                  </li>
                );
              })}
            </ul>
            <div>
              <wa-button
                size="s"
                appearance="plain"
                variant="brand"
                loading={sendTest.isPending}
                onClick={() =>
                  sendTest.mutate(undefined, {
                    onSuccess: ({ sent }) =>
                      showToast(
                        sent === 1
                          ? "Test nudge sent to one device."
                          : `Test nudge sent to ${sent} devices.`,
                        "bell",
                      ),
                    onError: (error) =>
                      showToast(
                        // 429: one test a minute; the server's line says so.
                        error instanceof ApiError && error.status === 429
                          ? error.message
                          : "Couldn't send a test nudge just now.",
                      ),
                  })
                }
              >
                Send a test nudge
              </wa-button>
            </div>
          </div>
        ) : null}
      </div>

      {paused && settings.pausedUntil ? (
        <wa-callout variant="neutral" appearance="filled" size="s">
          <wa-icon slot="icon" name="bell-slash" variant="regular"></wa-icon>
          <div className="wa-split wa-gap-s">
            <span>
              Nudges are paused until {formatLongDate(settings.pausedUntil)}. Enjoy the time away.
            </span>
            <wa-button
              size="s"
              appearance="outlined"
              variant="neutral"
              onClick={() => save({ pausedUntil: null })}
            >
              Resume nudges
            </wa-button>
          </div>
        </wa-callout>
      ) : null}

      <div className="wa-stack wa-gap-l">
        {NUDGE_KINDS.map((kind) => {
          const n = settings.nudges[kind];
          return (
            <div key={kind} className="tm-nudge-row">
              <wa-switch
                checked={n.enabled}
                hint={NUDGE_LABELS[kind].hint}
                onChange={(e) =>
                  save({ nudges: { [kind]: { ...n, enabled: (e.target as WaSwitch).checked } } })
                }
              >
                {NUDGE_LABELS[kind].label}
              </wa-switch>
              <TimeSelect
                label={`${NUDGE_LABELS[kind].label} time`}
                value={n.time}
                disabled={!n.enabled}
                onChange={(time) => save({ nudges: { [kind]: { ...n, time } } })}
              />
            </div>
          );
        })}
        <wa-switch
          checked={settings.followUpEnabled}
          hint="At most one, an hour after a morning or evening nudge."
          onChange={(e) => save({ followUpEnabled: (e.target as WaSwitch).checked })}
        >
          Follow-up nudge
        </wa-switch>
        <div className="wa-stack wa-gap-xs">
          <h3 className="tm-field-label">Quiet hours</h3>
          <p className="wa-caption-m tm-quiet">Nothing is sent between these times.</p>
          <div className="wa-grid wa-gap-m tm-two-up">
            <TimeSelect
              label="From"
              value={settings.quietHours.start}
              onChange={(start) => save({ quietHours: { ...settings.quietHours, start } })}
            />
            <TimeSelect
              label="Until"
              value={settings.quietHours.end}
              onChange={(end) => save({ quietHours: { ...settings.quietHours, end } })}
            />
          </div>
        </div>
        {paused ? null : (
          <div>
            <wa-button appearance="outlined" variant="neutral" onClick={() => setPauseOpen(true)}>
              <wa-icon slot="start" name="bell-slash" variant="regular"></wa-icon>
              Pause all nudges
            </wa-button>
          </div>
        )}
      </div>

      <Dialog
        open={pauseOpen}
        label="Pause all nudges"
        onClose={() => setPauseOpen(false)}
        footer={
          <>
            <wa-button appearance="plain" variant="neutral" onClick={() => setPauseOpen(false)}>
              Cancel
            </wa-button>
            <wa-button variant="brand" onClick={confirmPause}>
              Pause nudges
            </wa-button>
          </>
        }
      >
        <div className="wa-stack wa-gap-m">
          <p>For leave or a break. Tidemark stays here; it just won't nudge you.</p>
          <Segmented
            label="How long"
            hideLabel={false}
            value={pauseMode}
            options={[
              { value: "week", label: "1 week" },
              { value: "date", label: "Until a date" },
            ]}
            onChange={(v) => setPauseMode(v ?? "week")}
          />
          {pauseMode === "date" ? (
            <wa-input
              type="date"
              label="Pause until (inclusive)"
              min={todayDate}
              value={pauseDate}
              onInput={(e) => setPauseDate((e.target as HTMLInputElement).value)}
            ></wa-input>
          ) : null}
        </div>
      </Dialog>
    </Section>
  );
}

/* ── AI coach ─────────────────────────────────────────────────────────── */

function CoachSection() {
  const { coach } = useMeData();
  const updateCoach = useUpdateCoachSettings();
  const removeKey = useRemoveCoachKey();
  const deleteData = useDeleteCoachData();
  const [replacing, setReplacing] = useState(false);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [profile, setProfile] = useState(coach.profile);
  const paused = coachPausedCopy(coach.pausedReason);
  const status = updateCoach.isPending
    ? "Saving…"
    : updateCoach.isError
      ? "Couldn't save. Try again."
      : updateCoach.isSuccess
        ? "Saved"
        : null;

  return (
    <Section id="coach" title="AI coach" status={status}>
      <CoachKeyExplainer />
      {!coach.configured ? (
        <CoachKeyForm />
      ) : (
        <div className="wa-stack wa-gap-l">
          {paused ? (
            <wa-callout variant="warning" appearance="filled" size="s">
              <wa-icon slot="icon" name="feather"></wa-icon>
              {paused}
            </wa-callout>
          ) : null}
          <div className="wa-stack wa-gap-s">
            <div className="wa-cluster wa-gap-s">
              <wa-icon name="key"></wa-icon>
              <span>Key ending in …{coach.keyHint ?? "????"}</span>
              {replacing ? null : (
                <wa-button
                  size="s"
                  appearance="plain"
                  variant="brand"
                  onClick={() => setReplacing(true)}
                >
                  Replace
                </wa-button>
              )}
            </div>
            {replacing ? <CoachKeyForm replacing onSaved={() => setReplacing(false)} /> : null}
          </div>
          <wa-switch
            checked={coach.enabled}
            hint="Off stops every call to Anthropic. Existing notes stay until you delete them."
            onChange={(e) => updateCoach.mutate({ enabled: (e.target as WaSwitch).checked })}
          >
            Coach on
          </wa-switch>

          <wa-radio-group
            label="How thorough"
            value={coach.tier}
            onChange={(e) => {
              const tier = String((e.target as WaRadioGroup).value) as CoachTier;
              if ((COACH_TIERS as readonly string[]).includes(tier)) updateCoach.mutate({ tier });
            }}
          >
            {COACH_TIERS.map((tier) => (
              <wa-radio key={tier} value={tier} className="tm-tier">
                <span className="wa-stack wa-gap-3xs">
                  <span>
                    <strong>{TIER_COPY[tier].label}</strong>
                    {tier === "thorough" ? <span className="tm-quiet"> (default)</span> : null}
                    <span className="tm-quiet"> · {TIER_COPY[tier].estimate}</span>
                  </span>
                  <span className="wa-caption-m tm-quiet">{TIER_COPY[tier].detail}</span>
                </span>
              </wa-radio>
            ))}
          </wa-radio-group>

          <div className="wa-stack wa-gap-s">
            <h3 className="tm-field-label">Write a note automatically</h3>
            <p className="wa-caption-m tm-quiet">When off, you can still ask for one with a tap.</p>
            {COACH_TOUCHPOINTS.map((tp) => (
              <wa-switch
                key={tp}
                checked={coach.touchpoints[tp]}
                hint={TOUCHPOINT_COPY[tp].hint}
                onChange={(e) =>
                  updateCoach.mutate({ touchpoints: { [tp]: (e.target as WaSwitch).checked } })
                }
              >
                {TOUCHPOINT_COPY[tp].label}
              </wa-switch>
            ))}
          </div>

          <form
            className="wa-stack wa-gap-s"
            onSubmit={(e) => {
              e.preventDefault();
              updateCoach.mutate({ profile: profile.trim() });
            }}
          >
            <wa-textarea
              label="About you, for the coach"
              hint="Optional. Your role, what you're focused on, how you like feedback. Sent with each request."
              value={profile}
              maxlength={LIMITS.coachProfileMax}
              rows={3}
              resize="auto"
              with-count={profile.length >= LIMITS.coachProfileMax - 100}
              onInput={(e) => setProfile((e.target as WaTextarea).value ?? "")}
            ></wa-textarea>
            <div>
              <wa-button
                type="submit"
                size="s"
                appearance="outlined"
                variant="neutral"
                disabled={profile.trim() === coach.profile}
              >
                Save
              </wa-button>
            </div>
          </form>

          <p className="wa-body-s">
            This month:{" "}
            {coach.usage.calls === 1 ? "1 coach call" : `${coach.usage.calls} coach calls`}, about{" "}
            {formatCents(coach.usage.estimatedCents)} of your{" "}
            {formatCents(coach.usage.ceilingCents)} monthly limit, at Anthropic's list prices.
          </p>

          <div className="wa-cluster wa-gap-s">
            <Link to={paths.coachMemory()}>What the coach remembers</Link>
          </div>

          <div className="wa-cluster wa-gap-s">
            <wa-button appearance="plain" variant="neutral" onClick={() => setRemoveOpen(true)}>
              Remove key
            </wa-button>
            <wa-button appearance="outlined" variant="danger" onClick={() => setDeleteOpen(true)}>
              Delete all AI data
            </wa-button>
          </div>
        </div>
      )}

      <Dialog
        open={removeOpen}
        label="Remove your key?"
        onClose={() => setRemoveOpen(false)}
        footer={
          <>
            <wa-button
              appearance="plain"
              variant="neutral"
              {...AUTOFOCUS}
              onClick={() => setRemoveOpen(false)}
            >
              Cancel
            </wa-button>
            <wa-button
              variant="brand"
              loading={removeKey.isPending}
              onClick={() => removeKey.mutate(undefined, { onSuccess: () => setRemoveOpen(false) })}
            >
              Remove key
            </wa-button>
          </>
        }
      >
        <p>
          The key is deleted straight away and the coach turns off. Notes it already wrote stay
          until you delete them.
        </p>
      </Dialog>
      <Dialog
        open={deleteOpen}
        label="Delete all AI data?"
        onClose={() => setDeleteOpen(false)}
        footer={
          <>
            <wa-button
              appearance="plain"
              variant="neutral"
              {...AUTOFOCUS}
              onClick={() => setDeleteOpen(false)}
            >
              Cancel
            </wa-button>
            <wa-button
              variant="danger"
              loading={deleteData.isPending}
              onClick={() =>
                deleteData.mutate(undefined, {
                  onSuccess: () => {
                    setDeleteOpen(false);
                    showToast("AI data deleted.");
                  },
                })
              }
            >
              Delete AI data
            </wa-button>
          </>
        }
      >
        <p>
          This removes every coach note, what the coach remembers, themes and usage history,
          permanently. Your entries and the experiments you accepted stay.
        </p>
      </Dialog>
    </Section>
  );
}

/* ── Your data ────────────────────────────────────────────────────────── */

function DataSection() {
  const [open, setOpen] = useState(false);
  const del = useDeleteAllData();
  const navigate = useNavigate();
  return (
    <Section id="data" title="Your data">
      <div className="wa-stack wa-gap-s">
        <p className="wa-body-s">Download everything you've written in Tidemark.</p>
        <div className="wa-cluster wa-gap-s">
          <wa-button
            appearance="outlined"
            variant="neutral"
            href="/api/export?format=markdown"
            download="tidemark.md"
          >
            <wa-icon slot="start" name="download"></wa-icon>
            Export Markdown
          </wa-button>
          <wa-button
            appearance="outlined"
            variant="neutral"
            href="/api/export?format=json"
            download="tidemark.json"
          >
            <wa-icon slot="start" name="download"></wa-icon>
            Export JSON
          </wa-button>
        </div>
      </div>
      <div>
        <wa-button appearance="outlined" variant="danger" onClick={() => setOpen(true)}>
          Delete all Tidemark data
        </wa-button>
      </div>
      <Dialog
        open={open}
        label="Delete all Tidemark data?"
        onClose={() => setOpen(false)}
        footer={
          <>
            <wa-button
              appearance="plain"
              variant="neutral"
              {...AUTOFOCUS}
              onClick={() => setOpen(false)}
            >
              Cancel
            </wa-button>
            <wa-button
              variant="danger"
              loading={del.isPending}
              onClick={() =>
                del.mutate(undefined, {
                  onSuccess: () => {
                    setOpen(false);
                    showToast("All Tidemark data deleted.");
                    navigate(paths.today());
                  },
                })
              }
            >
              Delete everything
            </wa-button>
          </>
        }
      >
        <div className="wa-stack wa-gap-s">
          <p>This removes every Tidemark entry and review, permanently. Your account stays.</p>
          {del.isError ? <p role="alert">Couldn't delete just now. Try again.</p> : null}
        </div>
      </Dialog>
    </Section>
  );
}

/* ── Account ──────────────────────────────────────────────────────────── */

type Scheme = "system" | "light" | "dark";
declare global {
  interface Window {
    tidemarkSetScheme?: (pref: string | null) => void;
    tidemarkGetScheme?: () => string | null;
  }
}

function AccountSection() {
  const { user } = useMeData();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [scheme, setScheme] = useState<Scheme>(() => {
    const pref = window.tidemarkGetScheme?.();
    return pref === "light" || pref === "dark" ? pref : "system";
  });
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwDone, setPwDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);
  const [signOutOpen, setSignOutOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  async function changePassword(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    const current = String(data.get("current") ?? "");
    const parsed = newPassword.safeParse(String(data.get("next") ?? ""));
    if (!current) return setPwError("Enter your current password.");
    if (!parsed.success)
      return setPwError(parsed.error.issues[0]?.message ?? "Check the new password.");
    setPwError(null);
    setBusy(true);
    const { error } = await authClient.changePassword({
      currentPassword: current,
      newPassword: parsed.data,
      revokeOtherSessions: true,
    });
    setBusy(false);
    if (error)
      return setPwError(
        "That didn't work. Check your current password, or use a reset link below.",
      );
    form.reset();
    setPwDone(true);
  }

  async function sendReset() {
    const { error } = await authClient.requestPasswordReset({
      email: user.email,
      redirectTo: paths.resetPassword(),
    });
    if (!error) setResetSent(true);
  }

  /**
   * An explicit sign-out leaves nothing of this account on the device: its
   * unsynced drafts (after a warning), this browser's push subscription,
   * and the query cache. A session that merely expires keeps the drafts.
   */
  async function signOut(confirmed: boolean) {
    if (!confirmed && drafts.all(user.id).length > 0) return setSignOutOpen(true);
    setSigningOut(true);
    setSignOutError(null);
    await forgetThisDeviceOnSignOut();
    const { error } = await authClient.signOut();
    setSigningOut(false);
    if (error) return setSignOutError("Couldn't sign you out. Try again.");
    setSignOutOpen(false);
    drafts.removeAll(user.id);
    qc.clear();
    navigate(paths.signIn(), { replace: true });
  }

  return (
    <Section id="account" title="Account">
      <div className="wa-stack wa-gap-2xs">
        <span className="tm-field-label">Signed in as</span>
        <span>
          {user.name ? `${user.name} · ` : ""}
          {user.email}
        </span>
      </div>
      <p className="wa-body-s tm-quiet">
        Your account is shared with other Yehudar Development products, such as Sprint Diary.
        Deleting your Tidemark data doesn't delete the account.
      </p>
      <Segmented
        label="Appearance"
        hideLabel={false}
        value={scheme}
        options={[
          { value: "system", label: "System" },
          { value: "light", label: "Light" },
          { value: "dark", label: "Dark" },
        ]}
        onChange={(v) => {
          const next = v ?? "system";
          setScheme(next);
          window.tidemarkSetScheme?.(next === "system" ? null : next);
        }}
      />
      <form
        className="wa-stack wa-gap-s tm-narrow"
        onSubmit={(e) => void changePassword(e)}
        noValidate
      >
        <h3 className="tm-field-label">Change password</h3>
        <wa-input
          label="Current password"
          name="current"
          type="password"
          autocomplete="current-password"
          password-toggle
        ></wa-input>
        <wa-input
          label="New password"
          name="next"
          type="password"
          autocomplete="new-password"
          password-toggle
          hint={
            pwError ??
            "At least 10 characters. You'll stay signed in here and be signed out elsewhere."
          }
          className={pwError ? "tm-invalid" : ""}
        ></wa-input>
        <div className="wa-cluster wa-gap-s">
          <wa-button type="submit" appearance="outlined" variant="neutral" loading={busy}>
            Change password
          </wa-button>
          {pwDone ? (
            <span className="wa-caption-m" role="status">
              Password changed.
            </span>
          ) : null}
        </div>
        <p className="wa-caption-m tm-quiet">
          No password yet, or forgotten it?{" "}
          {resetSent ? (
            <span role="status">A reset link is on its way to {user.email}.</span>
          ) : (
            <button type="button" className="tm-link-button" onClick={() => void sendReset()}>
              Email me a link to set one
            </button>
          )}
        </p>
      </form>
      <div className="wa-cluster wa-gap-m">
        <wa-button
          appearance="outlined"
          variant="neutral"
          loading={signingOut && !signOutOpen}
          onClick={() => void signOut(false)}
        >
          Sign out
        </wa-button>
        {signOutError ? <span role="alert">{signOutError}</span> : null}
      </div>
      <Dialog
        open={signOutOpen}
        label="Sign out?"
        onClose={() => setSignOutOpen(false)}
        footer={
          <>
            <wa-button
              appearance="plain"
              variant="neutral"
              {...AUTOFOCUS}
              onClick={() => setSignOutOpen(false)}
            >
              Cancel
            </wa-button>
            <wa-button variant="brand" loading={signingOut} onClick={() => void signOut(true)}>
              Sign out anyway
            </wa-button>
          </>
        }
      >
        <p>You have writing that hasn't synced yet. Signing out removes it from this device.</p>
        {signOutError ? <p role="alert">{signOutError}</p> : null}
      </Dialog>
      <p className="wa-caption-m">
        <Link to={paths.support()}>Need to talk to someone?</Link>
      </p>
    </Section>
  );
}
