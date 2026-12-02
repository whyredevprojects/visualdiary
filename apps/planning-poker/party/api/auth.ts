/**
 * Sign-in comes from the shared account system (packages/accounts): the same Yehudar
 * Development account works in every product. Identity lives in ACCOUNTS_DB; Planning Poker's
 * own tables (DB) reference users by id only.
 */

import { type Branding, createAccountsAuth, memoizedAuth } from "@workspace/accounts/server";
import type { Env } from "./env";

export const BRANDING: Branding = {
  productName: "Planning Poker",
  accountName: "Yehudar Development",
};

export const getAuth = memoizedAuth<Env>((env) =>
  createAccountsAuth(env, { db: env.ACCOUNTS_DB, branding: BRANDING }),
);
