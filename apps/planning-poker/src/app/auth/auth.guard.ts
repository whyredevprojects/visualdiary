import { inject } from "@angular/core";
import type { ActivatedRouteSnapshot, RouterStateSnapshot } from "@angular/router";
import { safeNext } from "@workspace/accounts/client/core";
import { ACCOUNTS_CLIENT, AuthService } from "./auth.service";

/**
 * Signed-in pages: anyone else goes to the central login page, and comes back here afterwards.
 * When the session couldn't be checked (offline, accounts service down) the page opens anyway
 * and shows its own error: the login page couldn't help.
 */
export async function signedInGuard(
  _route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot,
): Promise<boolean> {
  const auth = inject(AuthService);
  const user = await auth.ready();
  if (user || auth.checkFailed()) return true;
  auth.signIn(state.url);
  return false;
}

/**
 * `/sign-in?next=…` (old bookmarks and links): straight on to the central login page.
 * Never part of opening a quick room.
 */
export function signInRedirect(route: ActivatedRouteSnapshot): false {
  inject(ACCOUNTS_CLIENT).goToLogin(safeNext(route.queryParamMap.get("next")));
  return false;
}

/**
 * `/auth/confirm#token=…`: sign-in links emailed by Planning Poker before central login. The
 * token stays in the URL fragment and goes on to the central confirm page.
 */
export function confirmRedirect(): false {
  inject(ACCOUNTS_CLIENT).forwardConfirmLink();
  return false;
}
