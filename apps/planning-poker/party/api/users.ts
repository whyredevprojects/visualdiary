/**
 * People's display names, by user id. Identity belongs to the central accounts service
 * (`env.ACCOUNTS`); Planning Poker's own tables reference users by id only.
 */

import {
  type AccountsApi,
  accountsUnavailable,
  describeError,
  GET_USERS_MAX,
} from "@workspace/accounts/app";

/**
 * Display names for `ids` (duplicates are fine). Ids the service doesn't know (deleted
 * accounts) are missing from the map. Asks in batches of GET_USERS_MAX; a failing service is a
 * 503, never a list of nameless members.
 */
export async function userNames(
  accounts: AccountsApi,
  ids: Iterable<string>,
): Promise<Map<string, string>> {
  const unique = [...new Set(ids)];
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += GET_USERS_MAX) {
    batches.push(unique.slice(i, i + GET_USERS_MAX));
  }
  let results: { id: string; name: string }[][];
  try {
    results = await Promise.all(batches.map((batch) => accounts.getUsers(batch)));
  } catch (error) {
    console.error("Accounts service getUsers failed", describeError(error));
    throw accountsUnavailable();
  }
  const names = new Map<string, string>();
  for (const users of results) for (const { id, name } of users) names.set(id, name);
  return names;
}
