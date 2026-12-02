/**
 * "Started earlier" (concept §2 "Forgotten clock-in"): clock in at the
 * scheduled start, 15 or 30 minutes ago, or a custom time. Backdated
 * punches are marked as edited.
 */

import type WaInput from "@awesome.me/webawesome/dist/components/input/input.js";
import { useState } from "react";
import type { SettingsDto } from "../../../shared/api/common";
import { formatClock, type Instant } from "../../../shared/domain";
import { earlierOptions } from "../../../shared/now/earlier";
import { instantOnWorkDate } from "../../../shared/now/model";
import { Dialog } from "../../components/ui";

export function StartedEarlierDialog({
  open,
  onClose,
  onPick,
  now,
  date,
  timeZone,
  settings,
  expectedStart,
  notBefore,
}: {
  open: boolean;
  onClose: () => void;
  onPick: (at: Instant) => void;
  now: Instant;
  date: string;
  timeZone: string;
  settings: SettingsDto;
  expectedStart: Instant | null;
  notBefore: Instant | null;
}) {
  const [custom, setCustom] = useState("");
  const [error, setError] = useState<string | null>(null);
  const clock = (at: Instant) => formatClock(at, timeZone, settings.display.clockFormat);
  const options = earlierOptions(now, expectedStart, notBefore, clock);

  const pick = (at: Instant) => {
    setError(null);
    setCustom("");
    onPick(at);
  };

  return (
    <Dialog open={open} label="When did you start?" onClose={onClose}>
      <div className="wa-stack wa-gap-m">
        <div className="wa-stack wa-gap-xs">
          {options.map((o) => (
            <wa-button
              key={o.key}
              appearance="outlined"
              variant="neutral"
              onClick={() => pick(o.at)}
            >
              <wa-icon slot="start" name="clock-rotate-left"></wa-icon>
              {o.label}
            </wa-button>
          ))}
        </div>
        <form
          className="wa-cluster wa-gap-xs wa-align-items-end"
          onSubmit={(e) => {
            e.preventDefault();
            if (!custom) return;
            const at = instantOnWorkDate(date, custom, timeZone, settings.rolloverHour);
            if (at > now) {
              setError("That time is in the future.");
              return;
            }
            pick(at);
          }}
        >
          <wa-input
            type="time"
            label="Another time"
            value={custom}
            required
            onInput={(e) => setCustom(String((e.target as WaInput).value ?? ""))}
          ></wa-input>
          <wa-button type="submit" variant="neutral" disabled={!custom}>
            Clock in
          </wa-button>
        </form>
        {error ? (
          <p className="wa-caption-m sg-now-error" role="alert">
            {error}
          </p>
        ) : null}
        <p className="wa-caption-m sg-quiet">A clock-in entered by hand carries the edited mark.</p>
      </div>
    </Dialog>
  );
}
