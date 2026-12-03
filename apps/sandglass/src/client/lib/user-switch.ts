/**
 * One sign-in now covers every Desk Drawer app, so the person using Sandglass
 * can change without Sandglass seeing a sign-out: someone signs out in another
 * app and someone else signs in there. When /me answers for a different user
 * than this browser last saw, forget what belonged to the previous one
 * before showing anything.
 *
 * Kept: queued punches in the outbox, which carry their owner and only ever
 * sync or show for that account (features/now/outbox.ts).
 */

import type { QueryClient } from "@tanstack/react-query";
import { noteSignedInUser } from "@workspace/accounts/client/core";

/**
 * Stops this browser getting the previous account's nudges. The server row
 * can't be removed (that needs the previous session); it is dropped after
 * the next failed send. Never registers a service worker; never throws.
 */
async function dropPushSubscription(): Promise<void> {
  try {
    if (!("serviceWorker" in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration("/");
    const sub = await reg?.pushManager?.getSubscription();
    await sub?.unsubscribe();
  } catch {
    // Best effort.
  }
}

/**
 * Call with every signed-in /me answer. Returns true when the user changed;
 * the previous user's cached queries (all but `keepKey`'s) and push
 * subscription are gone by then.
 */
export async function forgetPreviousUser(
  qc: QueryClient,
  userId: string,
  keepKey: string,
): Promise<boolean> {
  if (!noteSignedInUser(userId)) return false;
  qc.removeQueries({ predicate: (q) => q.queryKey[0] !== keepKey });
  await dropPushSubscription();
  return true;
}
