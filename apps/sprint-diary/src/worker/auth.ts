/**
 * Sign-in comes from the shared account system (packages/accounts): the
 * same account works in every product. This database is the identity
 * database, so Sprint Diary's tables can reference `users` directly.
 */

import {
  type AccountsAuth,
  type Branding,
  createAccountsAuth,
  memoizedAuth,
} from "@workspace/accounts/server";
import type { Env } from "./env";

export const BRANDING: Branding = {
  productName: "Visual Diary",
  accountName: "Yehudar Development",
};

export type Auth = AccountsAuth;

export const getAuth = memoizedAuth<Env>((env) =>
  createAccountsAuth(env, { db: env.DB, branding: BRANDING }),
);
