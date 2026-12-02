/**
 * Actions a deep link can ask the Now screen to perform: the manifest
 * shortcuts, notification buttons and iOS Shortcuts use /now?do=<action>.
 * Shared so the reminder planner (worker) and the client agree on them.
 */
export const NOW_ACTIONS = ["clock_in", "lunch", "step_out", "back", "done"] as const;

export type NowAction = (typeof NOW_ACTIONS)[number];

export const isNowAction = (value: string | null): value is NowAction =>
  value !== null && (NOW_ACTIONS as readonly string[]).includes(value);

/** The Now screen's URL, optionally performing `action` on arrival. */
export const nowUrl = (action?: NowAction): string => (action ? `/now?do=${action}` : "/now");
