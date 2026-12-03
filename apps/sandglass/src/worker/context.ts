/**
 * Per-request user context for feature routes: the
 * signed-in user's settings row (created on first use) and the parsed
 * SettingsContext the day arithmetic needs.
 */

import type { Context } from "hono";
import type { SettingsRow } from "./db/schema";
import type { AppEnv } from "./env";
import { ensureSettings, readSettings, type SettingsContext, settingsContext } from "./settings";

export interface UserContext {
  row: SettingsRow;
  ctx: SettingsContext;
}

/**
 * Call only behind `requireUser`. GETs use `readSettings`, so a request from
 * another site creates nothing.
 */
export async function userContext(c: Context<AppEnv>): Promise<UserContext> {
  const load = c.req.method === "GET" ? readSettings : ensureSettings;
  const row = await load(c.var.db, c.var.user.id, c.req.raw);
  return { row, ctx: settingsContext(row) };
}
