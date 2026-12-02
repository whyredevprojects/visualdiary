import { inject } from "@angular/core";
import type { ActivatedRouteSnapshot, RouterStateSnapshot, UrlTree } from "@angular/router";
import { Router } from "@angular/router";
import { AuthService } from "./auth.service";

/** Signed-in pages: anyone else goes to the sign-in page, and comes back here afterwards. */
export async function signedInGuard(
  _route: ActivatedRouteSnapshot,
  state: RouterStateSnapshot,
): Promise<true | UrlTree> {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = await auth.ready();
  return user ? true : router.createUrlTree(["/sign-in"], { queryParams: { next: state.url } });
}
