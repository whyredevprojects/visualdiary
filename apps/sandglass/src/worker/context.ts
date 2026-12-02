/**
 * Per-request user context for feature routes (foundation-owned): the
 * signed-in user's settings row (created on first use) and the parsed
 * SettingsContext the day arithmetic needs.
 */

import type { Context } from "hono";
import type { SettingsRow } from "./db/schema";
import type { AppEnv } from "./env";
import { ensureSettings, type SettingsContext, settingsContext } from "./settings";

export interface UserContext {
  row: SettingsRow;
  ctx: SettingsContext;
}

/** Call only behind `requireUser`. */
export async function userContext(c: Context<AppEnv>): Promise<UserContext> {
  const row = await ensureSettings(c.var.db, c.var.user.id, c.req.raw);
  return { row, ctx: settingsContext(row) };
}
