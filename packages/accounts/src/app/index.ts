/**
 * `@workspace/accounts/app`: everything an app's Worker needs to use the
 * central accounts service through its `ACCOUNTS` service binding. No
 * better-auth, no secrets, no identity database.
 */

export { safeNext } from "../client/safe-next";
export * from "../server/encoding";
export * from "../server/errors";
export type {
  AccountsApi,
  AccountsServiceKind,
  SessionResult,
  SessionUser,
  SignOutResult,
  UpdateNameResult,
  UserName,
} from "../service/api";
export { GET_USERS_MAX, NAME_MAX } from "../service/api";
export * from "./middleware";
export * from "./routes";
