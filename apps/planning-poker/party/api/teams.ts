/**
 * Teams, members, invite links and team sessions. Every route needs a signed-in user
 * (`requireUser`); a team the caller isn't in answers 404 (as if it didn't exist), and
 * owner-only actions answer 403 to members.
 */

import {
  badRequest,
  conflict,
  forbidden,
  notFound,
  randomToken,
  requireUser,
} from "@workspace/accounts/server";
import { type Context, Hono } from "hono";
import {
  type CreateTeamResponse,
  ID_PATTERN,
  type InviteDto,
  type InvitePreviewDto,
  type JoinTeamResponse,
  LIMITS,
  type MemberDto,
  type TeamDetailDto,
  type TeamRole,
  type TeamSessionDetailDto,
  type TeamSessionDto,
  type TeamSummaryDto,
  teamRoomName,
} from "../../src/app/shared/team-api";
import type { AppEnv } from "./env";
import { disconnectRooms, participantCounts } from "./rooms";
import * as store from "./store";

/** Open sessions whose live participant count the team page asks the rooms for. */
const COUNTED_SESSIONS = 20;

type Ctx = Context<AppEnv>;

// --- Input ---

async function jsonBody(c: Ctx): Promise<Record<string, unknown>> {
  const body: unknown = await c.req.json().catch(() => null);
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw badRequest("Expected a JSON object");
  }
  return body as Record<string, unknown>;
}

function nameField(body: Record<string, unknown>, max: number): string {
  const value = body["name"];
  const name = typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "";
  if (name.length === 0 || name.length > max) {
    const message = `Name must be 1–${max} characters`;
    throw badRequest(message, { name: message });
  }
  return name;
}

function tokenField(body: Record<string, unknown>): string {
  const token = body["token"];
  // 32 random bytes in base64url are 43 characters; allow some slack, refuse junk.
  if (typeof token !== "string" || !/^[A-Za-z0-9_-]{20,128}$/.test(token)) {
    throw notFound("Invite");
  }
  return token;
}

/** A path id in the Worker's format, or 404 (no query for junk). */
function idParam(c: Ctx, name: "teamId" | "sessionId" | "userId", what: string): string {
  const id = c.req.param(name) ?? "";
  if (name !== "userId" && !ID_PATTERN.test(id)) throw notFound(what);
  if (id.length === 0 || id.length > 128) throw notFound(what);
  return id;
}

// --- Access ---

/** The team and the caller's role, or 404 when it doesn't exist or they aren't in it. */
async function teamAccess(c: Ctx): Promise<{ team: store.TeamRow; role: TeamRole }> {
  const teamId = idParam(c, "teamId", "Team");
  const access = await store.membership(c.env.DB, teamId, c.var.user.id);
  if (!access) throw notFound("Team");
  return access;
}

async function ownerAccess(c: Ctx): Promise<store.TeamRow> {
  const { team, role } = await teamAccess(c);
  if (role !== "owner") throw forbidden("Only the team owner can do that");
  return team;
}

// --- Invites ---

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function newInvite(): Promise<{ dto: InviteDto; hash: string }> {
  const token = randomToken(32);
  return {
    dto: { token, path: `/join/${token}`, createdAt: Date.now() },
    hash: await sha256Hex(token),
  };
}

// --- Output ---

function sessionDto(
  row: store.SessionRow,
  names: Map<string, { name: string }>,
  participants: number | null = null,
): TeamSessionDto {
  return {
    id: row.id,
    teamId: row.team_id,
    name: row.name,
    roomName: teamRoomName(row.id),
    createdBy: row.created_by,
    createdByName: names.get(row.created_by)?.name ?? null,
    createdAt: row.created_at,
    closedAt: row.closed_at,
    closedBy: row.closed_by,
    closedByName: row.closed_by ? (names.get(row.closed_by)?.name ?? null) : null,
    participants,
  };
}

async function teamDetail(c: Ctx, team: store.TeamRow, role: TeamRole): Promise<TeamDetailDto> {
  const { DB, ACCOUNTS_DB } = c.env;
  const [memberRows, open, closed, invite] = await Promise.all([
    store.members(DB, team.id),
    store.openSessions(DB, team.id),
    store.closedSessions(DB, team.id, LIMITS.closedSessionsListed),
    store.inviteOf(DB, team.id),
  ]);
  const ids = [
    ...memberRows.map((m) => m.user_id),
    ...[...open, ...closed].flatMap((s) =>
      s.closed_by ? [s.created_by, s.closed_by] : [s.created_by],
    ),
  ];
  const [names, counts] = await Promise.all([
    store.userNames(ACCOUNTS_DB, ids),
    participantCounts(
      c.env,
      open.slice(0, COUNTED_SESSIONS).map((s) => s.id),
    ),
  ]);
  const members: MemberDto[] = memberRows.map((m) => ({
    userId: m.user_id,
    name: names.get(m.user_id)?.name ?? "Former account",
    email: names.get(m.user_id)?.email ?? "",
    role: m.role,
    joinedAt: m.joined_at,
  }));
  return {
    id: team.id,
    name: team.name,
    createdAt: team.created_at,
    role,
    members,
    openSessions: open.map((s) => sessionDto(s, names, counts.get(s.id) ?? null)),
    closedSessions: closed.map((s) => sessionDto(s, names)),
    invite: invite ? { createdAt: invite.created_at } : null,
  };
}

async function sessionDetail(
  c: Ctx,
  team: store.TeamRow,
  role: TeamRole,
  row: store.SessionRow,
): Promise<TeamSessionDetailDto> {
  const names = await store.userNames(
    c.env.ACCOUNTS_DB,
    row.closed_by ? [row.created_by, row.closed_by] : [row.created_by],
  );
  return { team: { id: team.id, name: team.name }, role, session: sessionDto(row, names) };
}

async function sessionAccess(c: Ctx) {
  const { team, role } = await teamAccess(c);
  const sessionId = idParam(c, "sessionId", "Session");
  const row = await store.sessionOf(c.env.DB, team.id, sessionId);
  if (!row) throw notFound("Session");
  return { team, role, row };
}

/**
 * Deletes the team (while the caller is its owner; with `onlyIfSoleMember`, while they are its
 * only member) and closes its open sessions' sockets. False when the condition no longer held.
 */
async function deleteTeamAndCloseRooms(
  c: Ctx,
  teamId: string,
  options: { onlyIfSoleMember?: boolean } = {},
): Promise<boolean> {
  const { deleted, openSessionIds } = await store.deleteTeam(
    c.env.DB,
    teamId,
    c.var.user.id,
    options,
  );
  if (deleted) await disconnectRooms(c.env, openSessionIds, null);
  return deleted;
}

/** Closes `userId`'s sockets in the team's open sessions (after they left or were removed). */
async function disconnectMember(c: Ctx, teamId: string, userId: string): Promise<void> {
  const open = await store.openSessions(c.env.DB, teamId);
  await disconnectRooms(
    c.env,
    open.map((s) => s.id),
    userId,
  );
}

// --- Routes ---

export const teamRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .get("/", async (c) => {
    const rows = await store.teamsOf(c.env.DB, c.var.user.id);
    return c.json<TeamSummaryDto[]>(
      rows.map((r) => ({
        id: r.id,
        name: r.name,
        role: r.role,
        memberCount: r.member_count,
        openSessionCount: r.open_session_count,
        createdAt: r.created_at,
      })),
    );
  })
  .post("/", async (c) => {
    const name = nameField(await jsonBody(c), LIMITS.teamNameMax);
    const team: store.TeamRow = {
      id: crypto.randomUUID(),
      name,
      created_by: c.var.user.id,
      created_at: Date.now(),
    };
    const invite = await newInvite();
    await store.createTeam(c.env.DB, team, {
      tokenHash: invite.hash,
      createdAt: invite.dto.createdAt,
    });
    return c.json<CreateTeamResponse>(
      { team: await teamDetail(c, team, "owner"), invite: invite.dto },
      201,
    );
  })
  .get("/:teamId", async (c) => {
    const { team, role } = await teamAccess(c);
    return c.json<TeamDetailDto>(await teamDetail(c, team, role));
  })
  .patch("/:teamId", async (c) => {
    const team = await ownerAccess(c);
    const name = nameField(await jsonBody(c), LIMITS.teamNameMax);
    await store.renameTeam(c.env.DB, team.id, name);
    return c.json<TeamDetailDto>(await teamDetail(c, { ...team, name }, "owner"));
  })
  .delete("/:teamId", async (c) => {
    const team = await ownerAccess(c);
    if (!(await deleteTeamAndCloseRooms(c, team.id))) {
      // Ownership moved (or the team went) since the check above
      await ownerAccess(c);
      throw conflict("The team changed. Reload and try again");
    }
    return c.body(null, 204);
  })
  // Invite link: owner only. The token is returned here and nowhere else.
  .post("/:teamId/invite", async (c) => {
    const team = await ownerAccess(c);
    const invite = await newInvite();
    await store.setInvite(c.env.DB, team.id, invite.hash, c.var.user.id, invite.dto.createdAt);
    return c.json<InviteDto>(invite.dto, 201);
  })
  .delete("/:teamId/invite", async (c) => {
    const team = await ownerAccess(c);
    await store.deleteInvite(c.env.DB, team.id);
    return c.body(null, 204);
  })
  // Members.
  .post("/:teamId/leave", async (c) => {
    const { team, role } = await teamAccess(c);
    const userId = c.var.user.id;
    if (role === "owner") {
      // The last member leaving: the team goes. Conditional on still being the only member, so
      // someone accepting the invite meanwhile isn't joined to a team that is then deleted.
      if (await deleteTeamAndCloseRooms(c, team.id, { onlyIfSoleMember: true })) {
        return c.body(null, 204);
      }
      throw conflict("Make someone else the owner before leaving the team");
    }
    // Only while still a plain member: an ownership transfer to them may have just committed.
    if (!(await store.removeMember(c.env.DB, team.id, userId))) {
      const now = await store.memberRole(c.env.DB, team.id, userId);
      if (now === null) throw notFound("Team");
      throw conflict("Make someone else the owner before leaving the team");
    }
    await disconnectMember(c, team.id, userId);
    return c.body(null, 204);
  })
  .delete("/:teamId/members/:userId", async (c) => {
    const team = await ownerAccess(c);
    const userId = idParam(c, "userId", "Member");
    if (userId === c.var.user.id) throw badRequest("Use leave to remove yourself");
    // Only a plain member, and only while the caller is still the owner.
    if (!(await store.removeMember(c.env.DB, team.id, userId, c.var.user.id))) {
      await ownerAccess(c);
      const role = await store.memberRole(c.env.DB, team.id, userId);
      if (role === null) throw notFound("Member");
      throw conflict("That member is the owner now");
    }
    await disconnectMember(c, team.id, userId);
    return c.body(null, 204);
  })
  .post("/:teamId/members/:userId/make-owner", async (c) => {
    const team = await ownerAccess(c);
    const userId = idParam(c, "userId", "Member");
    if (userId === c.var.user.id) throw badRequest("You are already the owner");
    if (!(await store.transferOwnership(c.env.DB, team.id, c.var.user.id, userId))) {
      throw notFound("Member");
    }
    return c.json<TeamDetailDto>(await teamDetail(c, team, "member"));
  })
  // Sessions: any member can create, close and reopen.
  .post("/:teamId/sessions", async (c) => {
    const { team, role } = await teamAccess(c);
    const name = nameField(await jsonBody(c), LIMITS.sessionNameMax);
    const row: store.SessionRow = {
      id: crypto.randomUUID(),
      team_id: team.id,
      name,
      created_by: c.var.user.id,
      created_at: Date.now(),
      closed_at: null,
      closed_by: null,
    };
    await store.createSession(c.env.DB, row);
    return c.json<TeamSessionDetailDto>(await sessionDetail(c, team, role, row), 201);
  })
  .get("/:teamId/sessions/:sessionId", async (c) => {
    const { team, role, row } = await sessionAccess(c);
    return c.json<TeamSessionDetailDto>(await sessionDetail(c, team, role, row));
  })
  .post("/:teamId/sessions/:sessionId/close", async (c) => {
    const { team, role, row } = await sessionAccess(c);
    const now = Date.now();
    if (await store.closeSession(c.env.DB, row.id, c.var.user.id, now)) {
      row.closed_at = now;
      row.closed_by = c.var.user.id;
    }
    // Closed now, by this request or an earlier one: disconnect either way, so pressing Close
    // again is a retry if a room didn't answer the first time.
    await disconnectRooms(c.env, [row.id], null);
    return c.json<TeamSessionDetailDto>(await sessionDetail(c, team, role, row));
  })
  .post("/:teamId/sessions/:sessionId/reopen", async (c) => {
    const { team, role, row } = await sessionAccess(c);
    await store.reopenSession(c.env.DB, row.id);
    return c.json<TeamSessionDetailDto>(
      await sessionDetail(c, team, role, { ...row, closed_at: null, closed_by: null }),
    );
  });

/**
 * Invite links (`/join/{token}` in the app). The token travels in the request body, never in a
 * URL, so it stays out of logs. Opening the join page only previews; joining is a POST.
 */
export const inviteRoutes = new Hono<AppEnv>()
  .use(requireUser)
  .post("/preview", async (c) => {
    const hash = await sha256Hex(tokenField(await jsonBody(c)));
    const team = await store.teamByInviteHash(c.env.DB, hash);
    if (!team) throw notFound("Invite");
    const [count, role] = await Promise.all([
      store.memberCount(c.env.DB, team.id),
      store.memberRole(c.env.DB, team.id, c.var.user.id),
    ]);
    return c.json<InvitePreviewDto>({
      teamId: team.id,
      teamName: team.name,
      memberCount: count,
      alreadyMember: role !== null,
    });
  })
  .post("/accept", async (c) => {
    const hash = await sha256Hex(tokenField(await jsonBody(c)));
    const team = await store.teamByInviteHash(c.env.DB, hash);
    if (!team) throw notFound("Invite");
    const userId = c.var.user.id;
    // Inserted only while the invite still leads to this team (not regenerated, team not deleted)
    if (await store.addMemberByInvite(c.env.DB, team.id, hash, userId, Date.now())) {
      return c.json<JoinTeamResponse>({ teamId: team.id, joined: true });
    }
    if ((await store.memberRole(c.env.DB, team.id, userId)) === null) throw notFound("Invite");
    return c.json<JoinTeamResponse>({ teamId: team.id, joined: false });
  });
