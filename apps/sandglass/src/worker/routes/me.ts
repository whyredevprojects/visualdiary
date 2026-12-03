import { Hono } from "hono";
import type { MeDto } from "../../shared/api";
import type { AppEnv } from "../env";
import { requireUser } from "../middleware";
import {
  activeAllowances,
  readSettings,
  toAllowanceDto,
  toSettingsDto,
  touchActive,
} from "../settings";

/** The signed-in user, their settings and allowances. Also records "app opened". */
export const meRoutes = new Hono<AppEnv>().use(requireUser).get("/", async (c) => {
  const { db, user } = c.var;
  const row = await touchActive(db, await readSettings(db, user.id, c.req.raw), c.req.raw);
  const allowanceRows = await activeAllowances(db, user.id);
  return c.json<MeDto>({
    user: { id: user.id, email: user.email, name: user.name },
    settings: toSettingsDto(row),
    allowances: allowanceRows.map(toAllowanceDto),
  });
});
