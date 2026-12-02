/**
 * The every-minute reminder run (concept §3 "PWA, install and reminders").
 * OWNED BY THE `settings_pwa` SLICE. Called from index.ts `scheduled`.
 *
 * Planned shape: read reminder_state rows with next_at <= now (one indexed
 * query when nothing is due), decide per user with a pure planner, send via
 * @workspace/push/server, record reminder_log, recompute next_at.
 */

import type { Env } from "../env";

export async function runReminders(_env: Env, _now: number): Promise<void> {
  // Nothing yet: the settings_pwa slice implements this.
}
