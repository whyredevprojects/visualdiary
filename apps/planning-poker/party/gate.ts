/**
 * Who may open a room's WebSocket (or reach a room at all). Runs in the Worker before
 * `routePartykitRequest`, so a refused request never reaches a Durable Object.
 *
 * - `/parties/planning-poker/planning-poker-{CODE}`: anonymous quick rooms, open to anyone.
 * - `/parties/planning-poker/t-{sessionId}`: team sessions. Needs a same-origin upgrade (403), a
 *   live session (401) according to the central accounts service (`env.ACCOUNTS`, 503 when it
 *   can't be asked), membership in the session's team (404, like the REST API) and an open
 *   session (403). Quick rooms never ask the accounts service.
 * - Anything else is 404, so nobody can mint room names that skip these checks.
 */

import { HttpError, sessionFor } from "@workspace/accounts/app";
import {
  ANONYMOUS_ROOM_PATTERN,
  type ApiErrorBody,
  PARTY,
  sessionIdOfChannel,
} from "../src/app/shared/team-api";
import type { Env } from "./api/env";
import { roomAccess } from "./api/store";
import { USER_ID_HEADER } from "./server";

/** Headers only the Worker (or partyserver's router) may set on a request to a room. */
const INTERNAL_HEADERS = [USER_ID_HEADER, "x-partykit-room", "x-partykit-props"];

function refuse(status: 401 | 403 | 404 | 503, code: string, message: string): Response {
  const body: ApiErrorBody = { error: { code, message } };
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

/** The request to route to the room (internal headers stripped or set), or a refusal. */
export async function gatePartyRequest(request: Request, env: Env): Promise<Request | Response> {
  const url = new URL(request.url);
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length !== 3 || parts[0] !== "parties" || parts[1] !== PARTY) {
    return refuse(404, "not_found", "No such room");
  }
  const name = parts[2] ?? "";
  const headers = new Headers(request.headers);
  for (const h of INTERNAL_HEADERS) headers.delete(h);

  if (ANONYMOUS_ROOM_PATTERN.test(name)) return new Request(request, { headers });

  const sessionId = sessionIdOfChannel(name);
  if (sessionId === null) return refuse(404, "not_found", "No such room");

  // Cross-site WebSocket hijacking: browsers send Origin on upgrades; it must be ours. Every
  // *.deskdrawer.work app shares the session cookie, so this check is what keeps a sibling app's
  // page from opening a team room as its visitor.
  const origin = request.headers.get("Origin");
  if (origin && origin !== url.origin) {
    return refuse(403, "forbidden", "Cross-origin request blocked");
  }

  let userId: string;
  try {
    // The whole Cookie header goes to the accounts service, which alone can read the session.
    const session = await sessionFor(env.ACCOUNTS, request);
    if (!session) return refuse(401, "unauthorized", "Please sign in");
    userId = session.user.id;
    // A renewed session cookie (session.setCookie) isn't relayed on the upgrade: the room page
    // loads the session through /api first, whose requireUser relays it.
  } catch (error) {
    if (error instanceof HttpError && error.status === 503) {
      return refuse(503, error.code, error.message);
    }
    throw error;
  }

  const access = await roomAccess(env.DB, sessionId, userId);
  if (!access?.member) return refuse(404, "not_found", "Session not found");
  if (!access.open) return refuse(403, "session_closed", "This session is closed");

  headers.set(USER_ID_HEADER, userId);
  // partyserver uses the client's `_pk` query parameter as the connection id and keeps
  // connections in a map by that id, where a second socket with the same id hides the first.
  // Team rooms get an id only the Worker picks (the client never needs to know it).
  url.searchParams.set("_pk", crypto.randomUUID());
  return new Request(url.toString(), {
    method: request.method,
    headers,
    body: request.body,
  });
}
