/**
 * Banners shown above every signed-in page (rendered by Shell): the "your
 * device is in another time zone" offer. The zone is never changed
 * silently (concept §2 "Time zone"): the user updates it or keeps it, and
 * "Keep" is remembered on this device for that pair of zones.
 */

import { useState } from "react";
import { zoneDiffers } from "../../../shared/settings/model";
import { deviceTimeZone } from "../../components/RequireAuth";
import { useMeData, useUpdateSettings } from "../../lib/queries";

const keptKey = (device: string, stored: string) => `sg-zone-keep:${device}:${stored}`;

function readKept(key: string): boolean {
  try {
    return localStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

const pretty = (zone: string) => zone.replace(/_/g, " ");

function TimeZoneOffer() {
  const { settings } = useMeData();
  const update = useUpdateSettings();
  const device = deviceTimeZone();
  const stored = settings.timeZone;
  const [kept, setKept] = useState(() => (device ? readKept(keptKey(device, stored)) : false));
  if (!zoneDiffers(device, stored) || kept || update.isSuccess) return null;

  const keep = () => {
    try {
      localStorage.setItem(keptKey(device, stored), "1");
    } catch {
      // Private mode: the offer just comes back next time.
    }
    setKept(true);
  };

  return (
    <wa-callout variant="neutral" appearance="filled" size="s" className="sg-settings-banner">
      <wa-icon slot="icon" name="globe"></wa-icon>
      <div className="wa-stack wa-gap-s">
        <span>
          This device is in {pretty(device)}, but Sandglass uses {pretty(stored)}. Switch to local
          time for new punches and reminders?
        </span>
        <div className="wa-cluster wa-gap-xs">
          <wa-button
            size="s"
            variant="brand"
            appearance="outlined"
            loading={update.isPending}
            onClick={() => update.mutate({ timeZone: device })}
          >
            Use {pretty(device)}
          </wa-button>
          <wa-button size="s" appearance="plain" variant="neutral" onClick={keep}>
            Keep {pretty(stored)}
          </wa-button>
        </div>
        {update.isError ? <span role="alert">Couldn't change it just now. Try again.</span> : null}
      </div>
    </wa-callout>
  );
}

export function ShellBanners() {
  return <TimeZoneOffer />;
}
