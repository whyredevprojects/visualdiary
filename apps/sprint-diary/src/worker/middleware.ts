import { requireUser as requireSession } from "@workspace/accounts/app";
import type { MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";
import { createDatabase } from "./db/client";
import type { AppEnv, AuthUser } from "./env";

export { sameOriginOnly } from "@workspace/accounts/app";

export const withServices = createMiddleware<AppEnv>(async (c, next) => {
  c.set("db", createDatabase(c.env.DB));
  await next();
});

/**
 * Keeps the signed-in user's row in `users` in step with the accounts
 * service, so Sprint Diary's foreign keys and member-name joins hold.
 *
 * In production this is the very row the accounts Worker writes (one
 * database until the identity split), so it changes nothing. Locally and in
 * tests the accounts service (or its fake) keeps users elsewhere, and this
 * is what creates them here. A name changed in another app shows up here on
 * the person's next request.
 */
export async function projectUser(db: D1Database, user: AuthUser): Promise<void> {
  const now = Date.now();
  await db.batch([
    // Only ever matches locally: a fake accounts service that restarted
    // hands out a new id for an address this database already has.
    db
      .prepare("update users set email = id || '@replaced.invalid' where email = ? and id != ?")
      .bind(user.email, user.id),
    db
      .prepare(
        `insert into users (id, name, email, email_verified, created_at, updated_at)
         values (?, ?, ?, 1, ?, ?)
         on conflict (id) do update set name = excluded.name, email = excluded.email,
           updated_at = excluded.updated_at
         where users.name != excluded.name or users.email != excluded.email`,
      )
      .bind(user.id, user.name, user.email, now, now),
  ]);
}

/**
 * 401 unless the request carries a live session (asked of the accounts
 * service); sets `c.var.user`, relays a renewed session cookie, and keeps
 * the user's projection row current.
 */
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const session = requireSession as unknown as MiddlewareHandler<AppEnv>;
  await session(c, async () => {
    await projectUser(c.env.DB, c.var.user);
    await next();
  });
});
