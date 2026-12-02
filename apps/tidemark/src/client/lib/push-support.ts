/**
 * Web Push capability detection and device labels. The pure helpers live in
 * the shared @workspace/push package; Tidemark adds its own copy here.
 * Unit-tested in push-support.test.ts.
 */

import type { PushSupport } from "@workspace/push/client";

export {
  detectPushSupport,
  deviceLabel,
  isIos,
  type PushEnv,
  type PushSupport,
  urlBase64ToUint8Array,
} from "@workspace/push/client";

/** The spec's copy for each state where nudges can't be turned on (concept §4). */
export const PUSH_UNAVAILABLE_COPY: Record<Exclude<PushSupport, "supported">, string> = {
  "ios-install":
    "On iPhone and iPad, nudges need Tidemark on your Home Screen. Tap Share, then Add to Home Screen, open it from there, and turn nudges on.",
  denied:
    "Notifications are blocked for Tidemark in this browser. You can allow them in your browser's site settings. Until then, Tidemark will simply be here when you open it.",
  unsupported:
    "This browser can't show notifications. Try Tidemark in another browser, or on your phone.",
};
