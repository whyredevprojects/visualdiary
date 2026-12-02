/**
 * Sign-in comes from the shared account system (packages/accounts): the
 * same Yehudar Development account works in every product. Identity lives
 * in ACCOUNTS_DB; Sandglass's own tables (DB) reference users by id only.
 */

import {
  type AccountsAuth,
  type Branding,
  createAccountsAuth,
  memoizedAuth,
} from "@workspace/accounts/server";
import type { Env } from "./env";

export const BRANDING: Branding = {
  productName: "Sandglass",
  accountName: "Yehudar Development",
};

export type Auth = AccountsAuth;

export const getAuth = memoizedAuth<Env>((env) =>
  createAccountsAuth(env, { db: env.ACCOUNTS_DB, branding: BRANDING }),
);
