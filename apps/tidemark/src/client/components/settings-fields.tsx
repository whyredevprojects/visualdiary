import type WaCheckbox from "@awesome.me/webawesome/dist/components/checkbox/checkbox.js";
import type WaSelect from "@awesome.me/webawesome/dist/components/select/select.js";
import { type FormEvent, useMemo, useState } from "react";
import type { Weekday } from "../../shared/domain";
import { setCoachKeySchema } from "../../shared/schemas";
import { ApiError } from "../lib/api";
import { useSetCoachKey } from "../lib/queries";

const DAYS: { value: Weekday; short: string; long: string }[] = [
  { value: 1, short: "Mon", long: "Monday" },
  { value: 2, short: "Tue", long: "Tuesday" },
  { value: 3, short: "Wed", long: "Wednesday" },
  { value: 4, short: "Thu", long: "Thursday" },
  { value: 5, short: "Fri", long: "Friday" },
  { value: 6, short: "Sat", long: "Saturday" },
  { value: 7, short: "Sun", long: "Sunday" },
];

export function WorkingDaysField({
  value,
  onChange,
}: {
  value: readonly Weekday[];
  onChange: (days: Weekday[]) => void;
}) {
  return (
    <wa-checkbox-group
      label="Working days"
      hint="These set when nudges come and how mornings refer to the last working day. You can write on any day."
      orientation="horizontal"
      className="tm-days"
    >
      {DAYS.map((d) => (
        <wa-checkbox
          key={d.value}
          checked={value.includes(d.value)}
          onChange={(e) => {
            const checked = (e.target as WaCheckbox).checked;
            const next = checked
              ? [...new Set([...value, d.value])]
              : value.filter((v) => v !== d.value);
            onChange(next.sort((a, b) => a - b));
          }}
        >
          <span aria-hidden="true">{d.short}</span>
          <span className="wa-visually-hidden">{d.long}</span>
        </wa-checkbox>
      ))}
    </wa-checkbox-group>
  );
}

function zoneLabel(zone: string): string {
  return zone.replace(/_/g, " ").replace(/\//g, " / ");
}

export function TimeZoneSelect({
  value,
  onChange,
}: {
  value: string;
  onChange: (zone: string) => void;
}) {
  const zones = useMemo(() => {
    let list: string[] = [];
    try {
      list = Intl.supportedValuesOf("timeZone");
    } catch {
      list = [];
    }
    return list.includes(value) ? list : [value, ...list];
  }, [value]);
  return (
    <wa-select
      label="Time zone"
      value={value}
      className="tm-zone-select"
      onChange={(e) => {
        const next = (e.target as WaSelect).value;
        if (typeof next === "string" && next) onChange(next);
      }}
    >
      {zones.map((z) => (
        <wa-option key={z} value={z}>
          {zoneLabel(z)}
        </wa-option>
      ))}
    </wa-select>
  );
}

/** Shows a zone with a Change button that reveals the picker. */
export function TimeZoneField({
  value,
  onChange,
}: {
  value: string;
  onChange: (zone: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  if (editing) return <TimeZoneSelect value={value} onChange={onChange} />;
  return (
    <div className="wa-stack wa-gap-2xs">
      <span className="tm-field-label">Time zone</span>
      <div className="wa-cluster wa-gap-s">
        <span>{zoneLabel(value)}</span>
        <wa-button size="s" variant="brand" appearance="plain" onClick={() => setEditing(true)}>
          Change
        </wa-button>
      </div>
    </div>
  );
}

/** Add or replace the Anthropic key. The key is checked by the server before it's stored. */
export function CoachKeyForm({
  onSaved,
  replacing = false,
}: {
  onSaved?: () => void;
  replacing?: boolean;
}) {
  const setKey = useSetCoachKey();
  const [error, setError] = useState<string | null>(null);

  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const raw = new FormData(e.currentTarget).get("apiKey");
    const parsed = setCoachKeySchema.safeParse({ apiKey: typeof raw === "string" ? raw : "" });
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Check the key");
      return;
    }
    setError(null);
    setKey.mutate(parsed.data.apiKey, {
      onSuccess: () => onSaved?.(),
      onError: (err) => {
        if (err instanceof ApiError && err.coachError === "invalid_key") {
          setError("Anthropic didn't accept this key. Check it and try again.");
        } else if (err instanceof ApiError && err.fields.apiKey) {
          setError(err.fields.apiKey);
        } else if (err instanceof ApiError && err.coachError === "no_credit") {
          setError("This key works, but the Anthropic account is out of credit.");
        } else {
          setError("Couldn't check the key just now. Try again in a moment.");
        }
      },
    });
  }

  return (
    <form onSubmit={onSubmit} className="wa-stack wa-gap-s" noValidate>
      <wa-input
        label={replacing ? "New Anthropic API key" : "Anthropic API key"}
        name="apiKey"
        type="password"
        autocomplete="off"
        spellcheck={false}
        placeholder="sk-ant-…"
        hint={error ?? "We check it with Anthropic once before saving it."}
        className={error ? "tm-invalid" : ""}
      ></wa-input>
      <div className="wa-cluster wa-gap-s">
        <wa-button type="submit" variant="brand" appearance="outlined" loading={setKey.isPending}>
          <wa-icon slot="start" name="key"></wa-icon>
          {replacing ? "Replace key" : "Save key"}
        </wa-button>
      </div>
    </form>
  );
}

export function CoachKeyExplainer() {
  return (
    <div className="wa-stack wa-gap-s wa-body-s">
      <p>
        The coach uses your own Anthropic API key. It's stored encrypted and used only from our
        server, never in your browser. When the coach writes a note, the entries it needs are sent
        to Anthropic with your key.
      </p>
      <p>
        We recommend a dedicated key in its own workspace with a monthly spend limit, so there's a
        hard ceiling on what it can cost. See{" "}
        <a href="https://www.anthropic.com/legal/commercial-terms" target="_blank" rel="noreferrer">
          Anthropic's API data usage terms
        </a>
        .
      </p>
      <p className="tm-quiet">
        The coach is not therapy, and it doesn't monitor your entries for emergencies.
      </p>
    </div>
  );
}
