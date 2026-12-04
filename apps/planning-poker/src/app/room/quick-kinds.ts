// The saved voting types a quick room offers a signed-in person (section 6 of
// docs/planning-poker/custom-kinds-ux.md): their own and those on in their teams. Loaded with a
// dynamic import from the quick room, so AuthService and the API client stay out of the initial
// bundle (see CLAUDE.md). Never sends anyone to log in: signed out, it offers nothing.
import type { Injector } from "@angular/core";
import { AuthService } from "../auth/auth.service";
import { TeamApiService } from "../services/team-api.service";
import type { TeamKindsDto } from "../shared/team-api";

/** The list for the quick room's picker, or null when nobody is signed in (or it failed). */
export async function loadQuickKinds(injector: Injector): Promise<TeamKindsDto | null> {
  const user = await injector.get(AuthService).ready();
  if (!user) return null;
  try {
    const { kinds } = await injector.get(TeamApiService).availableKinds();
    return { off: [], kinds };
  } catch {
    return null;
  }
}
