import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { ApiError } from "../../lib/api";
import { keys, useConfig } from "../../lib/queries";
import { showToast } from "../../lib/toast";
import {
  currentPushSupport,
  currentSubscription,
  PUSH_UNAVAILABLE_COPY,
  type PushSupport,
  subscribeThisDevice,
  unsubscribeThisDevice,
} from "./push";
import { usePushDevices, useRemoveDevice, useSendTestPush } from "./queries";

export interface PushState {
  support: PushSupport;
  /** This browser's subscription endpoint, if subscribed. */
  endpoint: string | null;
  checking: boolean;
  busy: boolean;
  /** Message after a failed attempt. */
  problem: string | null;
  enable: () => Promise<boolean>;
  disable: () => Promise<void>;
}

export function usePushState(): PushState {
  const config = useConfig();
  const qc = useQueryClient();
  const [support, setSupport] = useState<PushSupport>(() => currentPushSupport());
  const [endpoint, setEndpoint] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void currentSubscription().then((sub) => {
      if (cancelled) return;
      setEndpoint(sub?.endpoint ?? null);
      setChecking(false);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const enable = useCallback(async () => {
    setBusy(true);
    setProblem(null);
    const result = await subscribeThisDevice(config.data?.vapidPublicKey ?? null);
    setBusy(false);
    setSupport(currentPushSupport());
    if (result.ok) {
      const sub = await currentSubscription();
      setEndpoint(sub?.endpoint ?? null);
      void qc.invalidateQueries({ queryKey: keys.devices });
      return true;
    }
    if (result.reason === "not_configured")
      setProblem("Reminders aren't available on this server yet.");
    else if (result.reason === "failed")
      setProblem("Couldn't turn reminders on just now. Try again.");
    return false;
  }, [config.data?.vapidPublicKey, qc]);

  const disable = useCallback(async () => {
    setBusy(true);
    setProblem(null);
    try {
      await unsubscribeThisDevice();
      setEndpoint(null);
      void qc.invalidateQueries({ queryKey: keys.devices });
    } catch {
      setProblem("Couldn't turn reminders off just now. Try again.");
    } finally {
      setBusy(false);
    }
  }, [qc]);

  return { support, endpoint, checking, busy, problem, enable, disable };
}

/** The neutral callout for iOS-not-installed, blocked or unsupported. */
export function PushUnavailable({ support }: { support: PushSupport }) {
  if (support === "supported") return null;
  return (
    <wa-callout variant="neutral" appearance="filled" size="s">
      <wa-icon slot="icon" name="bell-slash" variant="regular"></wa-icon>
      {PUSH_UNAVAILABLE_COPY[support]}
    </wa-callout>
  );
}

/** Turn on/off for this device, the device list and the test button. */
export function PushControls({ push }: { push: PushState }) {
  const devices = usePushDevices();
  const removeDevice = useRemoveDevice();
  const sendTest = useSendTestPush();
  return (
    <div className="wa-stack wa-gap-m">
      <PushUnavailable support={push.support} />
      {push.support === "supported" && !push.checking ? (
        push.endpoint ? (
          <div className="wa-cluster wa-gap-s">
            <span className="wa-cluster wa-gap-xs">
              <wa-icon name="bell" variant="regular"></wa-icon> Reminders are on for this device.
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
              Turn on reminders on this device
            </wa-button>
          </div>
        )
      ) : null}
      {push.problem ? <p className="wa-body-s">{push.problem}</p> : null}
      {devices.data && devices.data.length > 0 ? (
        <div className="wa-stack wa-gap-xs">
          <h3 className="sg-settings-label">Devices that get reminders</h3>
          <ul className="sg-settings-devices wa-list-plain wa-stack wa-gap-2xs">
            {devices.data.map((d) => {
              const current = d.endpoint === push.endpoint;
              return (
                <li key={d.id} className="wa-split wa-gap-s">
                  <span>
                    {d.label}
                    {current ? <span className="sg-quiet"> · this device</span> : null}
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
                        ? "Test reminder sent to one device."
                        : `Test reminder sent to ${sent} devices.`,
                      "bell",
                    ),
                  onError: (error) =>
                    showToast(
                      error instanceof ApiError && error.status === 429
                        ? error.message
                        : "Couldn't send a test reminder just now.",
                    ),
                })
              }
            >
              Send a test reminder
            </wa-button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
