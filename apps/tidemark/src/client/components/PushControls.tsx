import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import {
  currentPushSupport,
  currentSubscription,
  subscribeThisDevice,
  unsubscribeThisDevice,
} from "../lib/push";
import { PUSH_UNAVAILABLE_COPY, type PushSupport } from "../lib/push-support";
import { keys, useConfig } from "../lib/queries";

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
      setProblem("Nudges aren't available on this server yet.");
    else if (result.reason === "failed") setProblem("Couldn't turn nudges on just now. Try again.");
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
      setProblem("Couldn't turn nudges off just now. Try again.");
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
