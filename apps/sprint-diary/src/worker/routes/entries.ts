import { conflict } from "@workspace/accounts/server";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import type { EntryDto } from "../../shared/api-types";
import { updateEntrySchema } from "../../shared/schemas";
import { requireOwnEntry } from "../access";
import { entries } from "../db/schema";
import { toEntryDto } from "../dto";
import type { AppEnv } from "../env";
import { updateEntryInSprint } from "../guarded-writes";
import { parseBody } from "../lib/validation";
import { requireUser } from "../middleware";
import { assertEntryDates } from "../sprint-rules";

export const entryRoutes = new Hono<AppEnv>()
  .use(requireUser)

  .patch("/:entryId", async (c) => {
    const { db, user } = c.var;
    const { entry, sprint } = await requireOwnEntry(db, c.req.param("entryId"), user.id);
    const input = await parseBody(c, updateEntrySchema);
    const next = {
      ...entry,
      startDate: input.startDate ?? entry.startDate,
      endDate: input.endDate ?? entry.endDate,
      text: input.text ?? entry.text,
      sentiment: input.sentiment ?? entry.sentiment,
      updatedAt: Date.now(),
    };
    assertEntryDates(sprint, next.startDate, next.endDate);

    if (!(await updateEntryInSprint(db, next, sprint))) {
      throw conflict("The sprint's dates just changed. Reload and try again.");
    }
    return c.json<EntryDto>(toEntryDto(next));
  })

  .delete("/:entryId", async (c) => {
    const { db, user } = c.var;
    const { entry } = await requireOwnEntry(db, c.req.param("entryId"), user.id);
    // Links referencing the entry go with it (ON DELETE CASCADE).
    await db.delete(entries).where(eq(entries.id, entry.id));
    return c.body(null, 204);
  });
