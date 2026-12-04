import { TestBed } from "@angular/core/testing";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { jsonResponse, signIn } from "../../testing/fake-auth";
import { AuthService } from "../auth/auth.service";
import { ApiError, errorMessage, FETCH, isNotFound, TeamApiService } from "./team-api.service";

let fetchMock: ReturnType<typeof vi.fn<typeof fetch>>;
let api: TeamApiService;

beforeEach(() => {
  fetchMock = vi.fn<typeof fetch>(async () => jsonResponse(200, {}));
  TestBed.configureTestingModule({ providers: [{ provide: FETCH, useValue: fetchMock }] });
  api = TestBed.inject(TeamApiService);
});

const call = (i = 0) => {
  const [url, init] = fetchMock.mock.calls[i] ?? [];
  return { url, method: init?.method, body: init?.body, headers: init?.headers };
};

describe("TeamApiService", () => {
  it("API-01: GETs under /api with the session cookie", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(200, [{ id: "t1" }]));
    await expect(api.teams()).resolves.toEqual([{ id: "t1" }]);
    expect(call()).toMatchObject({ url: "/api/teams", method: "GET", body: undefined });
    expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe("same-origin");
  });

  it("API-02: writes send JSON", async () => {
    await api.createTeam("Platform");
    expect(call()).toMatchObject({
      url: "/api/teams",
      method: "POST",
      body: '{"name":"Platform"}',
      headers: { "content-type": "application/json" },
    });
  });

  it("API-03: every endpoint's method and path", async () => {
    fetchMock.mockImplementation(async () => jsonResponse(200, {}));
    await api.team("t1");
    await api.renameTeam("t1", "N");
    await api.deleteTeam("t1");
    await api.regenerateInvite("t1");
    await api.leaveTeam("t1");
    await api.removeMember("t1", "u2");
    await api.makeOwner("t1", "u2");
    await api.createRoom("t1", "Checkout");
    await api.room("t1", "r1");
    await api.updateRoom("t1", "r1", { archived: true });
    await api.deleteRoom("t1", "r1");
    await api.roomSessions("t1", "r1");
    await api.roomSessions("t1", "r1", 1700);
    await api.startSession("t1", "r1", "S");
    await api.session("t1", "s1");
    await api.closeSession("t1", "s1");
    await api.reopenSession("t1", "s1");
    await api.previewInvite("tok");
    await api.acceptInvite("tok");
    expect(fetchMock.mock.calls.map(([url, init]) => `${init?.method} ${url}`)).toEqual([
      "GET /api/teams/t1",
      "PATCH /api/teams/t1",
      "DELETE /api/teams/t1",
      "POST /api/teams/t1/invite",
      "POST /api/teams/t1/leave",
      "DELETE /api/teams/t1/members/u2",
      "POST /api/teams/t1/members/u2/make-owner",
      "POST /api/teams/t1/rooms",
      "GET /api/teams/t1/rooms/r1",
      "PATCH /api/teams/t1/rooms/r1",
      "DELETE /api/teams/t1/rooms/r1",
      "GET /api/teams/t1/rooms/r1/sessions",
      "GET /api/teams/t1/rooms/r1/sessions?before=1700",
      "POST /api/teams/t1/rooms/r1/sessions",
      "GET /api/teams/t1/sessions/s1",
      "POST /api/teams/t1/sessions/s1/close",
      "POST /api/teams/t1/sessions/s1/reopen",
      "POST /api/invites/preview",
      "POST /api/invites/accept",
    ]);
    // The invite token travels in the body, never the URL
    expect(call(18).body).toBe('{"token":"tok"}');
  });

  it("API-09: room writes send their bodies; a blank session name is left to the server", async () => {
    await api.updateRoom("t1", "r1", { name: "Ledger" });
    await api.startSession("t1", "r1", "  Checkout · 4 Dec ");
    await api.startSession("t1", "r1", "   ");
    await api.startSession("t1", "r1");
    expect(fetchMock.mock.calls.map(([, init]) => init?.body)).toEqual([
      '{"name":"Ledger"}',
      '{"name":"Checkout · 4 Dec"}',
      "{}",
      "{}",
    ]);
  });

  it("API-04: 204 resolves to undefined", async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(204, null));
    await expect(api.leaveTeam("t1")).resolves.toBeUndefined();
  });

  it("API-05: errors carry the API's status, code, message and fields", async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse(400, {
        error: {
          code: "bad_request",
          message: "Name must be 1–60 characters",
          fields: { name: "x" },
        },
      }),
    );
    const err = await api.createTeam("").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 400, code: "bad_request", fields: { name: "x" } });
    expect(errorMessage(err)).toBe("Name must be 1–60 characters");
  });

  it("API-06: 404 is recognisable; a body-less error still has a message", async () => {
    fetchMock.mockResolvedValueOnce(new Response("nope", { status: 404 }));
    const err = await api.team("t9").catch((e: unknown) => e);
    expect(isNotFound(err)).toBe(true);
    expect(errorMessage(err)).toBe("Something went wrong. Try again.");
  });

  it("API-07: 401 marks the session as ended", async () => {
    const auth = TestBed.inject(AuthService);
    signIn(auth);
    fetchMock.mockResolvedValueOnce(
      jsonResponse(401, { error: { code: "unauthorized", message: "Sign in" } }),
    );
    await expect(api.teams()).rejects.toMatchObject({ status: 401 });
    expect(auth.status()).toBe("signed-out");
  });

  it("API-08: network failures become status 0", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await expect(api.teams()).rejects.toMatchObject({ status: 0, code: "network" });
  });
});
