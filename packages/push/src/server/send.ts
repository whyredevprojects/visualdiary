/**
 * Sending one Web Push message, and deciding what a push service's answer
 * means for the device that was addressed (RFC 8030 §5, §6):
 * - 404/410: the subscription is gone; remove it at once.
 * - 413: our payload is too big. That's our bug, not the device's: logged,
 *   and not counted against the device.
 * - 429 and 5xx: the push service is busy or down. Not counted either; a
 *   Retry-After skips that device until then (capped at a day).
 * - Other 4xx and network errors: counted; removed after MAX_PUSH_FAILURES
 *   in a row.
 *
 * Storage-free: each app keeps its own subscription table and applies the
 * `DeviceUpdate` that `deviceUpdateFor` returns.
 */

import type { PushPayload } from "../shared/index";
import { encryptPayload } from "./encrypt";
import { type VapidKeys, vapidAuthorization } from "./vapid";

/** Subscriptions failing this many times in a row are removed. */
export const MAX_PUSH_FAILURES = 5;
/** Push services keep an undelivered message this long (seconds). */
export const PUSH_TTL_SECONDS = 4 * 60 * 60;
/** The longest Retry-After we honour. */
export const MAX_PUSH_BACKOFF_MS = 24 * 60 * 60_000;

export interface PushContext {
  keys: VapidKeys;
  subject: string;
  /** Injectable for tests. */
  fetch?: typeof fetch;
}

/** The parts of a stored subscription a send needs. */
export interface PushTarget {
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type PushOutcome =
  | { kind: "sent" }
  | { kind: "gone" }
  /** The push service is throttling or down: not the device's fault. */
  | { kind: "busy"; retryAfterMs: number | null }
  /** We sent something the service won't take (413): our bug. */
  | { kind: "rejected_payload" }
  | { kind: "failed" };

export interface SendOptions {
  /** Topic used when the payload's tag has no url-safe characters. */
  fallbackTopic?: string;
  /** Seconds the push service keeps an undelivered message. */
  ttlSeconds?: number;
  urgency?: "very-low" | "low" | "normal" | "high";
}

/** Retry-After as delay-seconds or an HTTP date, in ms from `now` (null if absent/invalid). */
export function parseRetryAfter(value: string | null, now: number): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  let ms: number;
  if (/^\d+$/.test(trimmed)) ms = Number(trimmed) * 1000;
  else {
    const at = Date.parse(trimmed);
    if (Number.isNaN(at)) return null;
    ms = at - now;
  }
  if (ms <= 0) return null;
  return Math.min(ms, MAX_PUSH_BACKOFF_MS);
}

/** Replaces an undelivered message with the same topic (≤ 32 url-safe chars). */
export function pushTopic(tag: string, fallback = "push"): string {
  return tag.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 32) || fallback;
}

export async function sendOne(
  ctx: PushContext,
  sub: PushTarget,
  payload: PushPayload,
  options: SendOptions = {},
): Promise<PushOutcome> {
  try {
    const body = await encryptPayload(
      new TextEncoder().encode(JSON.stringify(payload)),
      sub.p256dh,
      sub.auth,
    );
    const res = await (ctx.fetch ?? fetch)(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: await vapidAuthorization(ctx.keys, sub.endpoint, ctx.subject),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(options.ttlSeconds ?? PUSH_TTL_SECONDS),
        Urgency: options.urgency ?? "normal",
        Topic: pushTopic(payload.tag, options.fallbackTopic),
      },
      body,
    });
    await res.body?.cancel();
    if (res.ok) return { kind: "sent" };
    if (res.status === 404 || res.status === 410) return { kind: "gone" };
    if (res.status === 413) {
      console.error("Push payload rejected as too large", { tag: payload.tag });
      return { kind: "rejected_payload" };
    }
    if (res.status === 429 || res.status >= 500) {
      return {
        kind: "busy",
        retryAfterMs: parseRetryAfter(res.headers.get("Retry-After"), Date.now()),
      };
    }
    return { kind: "failed" };
  } catch (error) {
    console.error("Push send failed", describePushError(error));
    return { kind: "failed" };
  }
}

/** What to do with a stored subscription after a send. */
export type DeviceUpdate =
  | { kind: "delete" }
  | { kind: "succeeded"; at: number }
  | { kind: "backoff"; until: number }
  | { kind: "count_failure" }
  | { kind: "none" };

/**
 * The bookkeeping for one device after `outcome`: `failureCount` is the
 * count stored before this send.
 */
export function deviceUpdateFor(
  outcome: PushOutcome,
  failureCount: number,
  now: number,
): DeviceUpdate {
  switch (outcome.kind) {
    case "sent":
      return { kind: "succeeded", at: now };
    case "gone":
      return { kind: "delete" };
    case "rejected_payload":
      return { kind: "none" };
    case "busy":
      return outcome.retryAfterMs === null
        ? { kind: "none" }
        : { kind: "backoff", until: now + outcome.retryAfterMs };
    default:
      // "failed": an error that is the device's (other 4xx, network).
      return failureCount + 1 >= MAX_PUSH_FAILURES ? { kind: "delete" } : { kind: "count_failure" };
  }
}

/** True when a device is not backing off at `now`. */
export function isDeviceReady(backoffUntil: number | null, now: number): boolean {
  return backoffUntil === null || backoffUntil <= now;
}

function describePushError(error: unknown): { name: string; message: string } {
  // Never log a non-Error value itself: it could carry a payload or keys.
  if (error instanceof Error) return { name: error.name, message: error.message };
  return { name: typeof error, message: "non-Error thrown" };
}
