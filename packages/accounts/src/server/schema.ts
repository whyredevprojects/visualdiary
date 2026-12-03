/**
 * The shared identity tables, owned by better-auth (see ./auth.ts).
 *
 * They live in the identity database that every product binds. Object keys
 * must match better-auth's field names; column names are ours.
 *
 * Migrations for these tables are applied to the identity database from
 * apps/sprint-diary/migrations (it was the first product and its database
 * became the identity database). A product that keeps its own data in a
 * separate database references users by id only; SQLite can't enforce a
 * foreign key across databases.
 */

import { index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/** better-auth reads and writes these timestamps as Date objects. */
const authTimestamp = (name: string) => integer(name, { mode: "timestamp_ms" }).notNull();

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  /** better-auth lower-cases emails before storing them. */
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).notNull().default(false),
  image: text("image"),
  createdAt: authTimestamp("created_at"),
  updatedAt: authTimestamp("updated_at"),
});

export const sessions = sqliteTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    token: text("token").notNull().unique(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: authTimestamp("expires_at"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: authTimestamp("created_at"),
    updatedAt: authTimestamp("updated_at"),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/**
 * One row per linked sign-in provider (e.g. a future Google or GitHub link).
 * Sign-in by emailed link or code needs no row here. `password` is
 * vestigial: sign-in is passwordless and migration 0002_passwordless
 * removed the old password rows, but the column stays because
 * better-auth's adapter expects it (dropping it would mean rebuilding the
 * table in SQLite).
 */
export const accounts = sqliteTable(
  "accounts",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp_ms" }),
    refreshTokenExpiresAt: integer("refresh_token_expires_at", { mode: "timestamp_ms" }),
    scope: text("scope"),
    password: text("password"),
    createdAt: authTimestamp("created_at"),
    updatedAt: authTimestamp("updated_at"),
  },
  (t) => [index("accounts_user_idx").on(t.userId)],
);

/** Short-lived values: sign-in link tokens and codes (hashed), OAuth state. */
export const verifications = sqliteTable(
  "verifications",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: authTimestamp("expires_at"),
    createdAt: authTimestamp("created_at"),
    updatedAt: authTimestamp("updated_at"),
  },
  (t) => [index("verifications_identifier_idx").on(t.identifier)],
);

/**
 * Passkeys (WebAuthn credentials), owned by better-auth's passkey plugin
 * (`@better-auth/passkey`). Ceremonies run only on the login origin, with
 * RP ID `deskdrawer.work` (see ./passkeys.ts). The object keys are the
 * plugin's field names, `credentialID` included.
 *
 * Two columns are ours, which the plugin never reads: `lastUsedAt` (set on
 * every passkey sign-in) and `userHandle` (the WebAuthn user handle the
 * plugin made up for this credential, base64url, kept so the account page
 * can tell the browser which credentials are still valid through the
 * WebAuthn Signal API). Both are null for a passkey that has none yet.
 */
export const passkeys = sqliteTable(
  "passkeys",
  {
    id: text("id").primaryKey(),
    name: text("name"),
    publicKey: text("public_key").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    credentialID: text("credential_id").notNull().unique(),
    counter: integer("counter").notNull(),
    deviceType: text("device_type").notNull(),
    backedUp: integer("backed_up", { mode: "boolean" }).notNull(),
    transports: text("transports"),
    aaguid: text("aaguid"),
    createdAt: authTimestamp("created_at"),
    lastUsedAt: integer("last_used_at", { mode: "timestamp_ms" }),
    userHandle: text("user_handle"),
  },
  (t) => [index("passkeys_user_idx").on(t.userId)],
);
