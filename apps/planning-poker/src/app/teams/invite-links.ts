import type { InviteDto } from "../shared/team-api";

// Only the invite token's hash is stored on the server, so a link can be shown only when it is
// created. The owner's browser keeps the newest one it created, to show and copy it later. A link
// regenerated elsewhere (another device) no longer matches the team's invite and isn't shown.

const key = (teamId: string) => `pp-invite-${teamId}`;

interface Stored {
  path: string;
  createdAt: number;
}

export function rememberInvite(teamId: string, invite: InviteDto): void {
  try {
    const stored: Stored = { path: invite.path, createdAt: invite.createdAt };
    localStorage.setItem(key(teamId), JSON.stringify(stored));
  } catch {
    // Storage unavailable: the link is shown until the page is left
  }
}

/** The stored link's path if it is still the team's current invite (`activeCreatedAt`). */
export function readInvite(teamId: string, activeCreatedAt: number | null): string | null {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key(teamId)) ?? "null");
    if (typeof raw !== "object" || raw === null) return null;
    const { path, createdAt } = raw as Record<string, unknown>;
    if (
      typeof path === "string" &&
      path.startsWith("/join/") &&
      typeof createdAt === "number" &&
      createdAt === activeCreatedAt
    ) {
      return path;
    }
    forgetInvite(teamId);
    return null;
  } catch {
    return null;
  }
}

export function forgetInvite(teamId: string): void {
  try {
    localStorage.removeItem(key(teamId));
  } catch {
    // Nothing to do
  }
}
