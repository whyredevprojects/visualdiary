import { TestBed } from "@angular/core/testing";
import { provideRouter, Router } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTeamApiStub,
  TEAM_ID,
  type TeamApiStub,
  teamDetail,
} from "../../testing/team-api-stub";
import { ApiError, TeamApiService } from "../services/team-api.service";
import { TeamsPanelComponent } from "./teams-panel";

let api: TeamApiStub;
let router: Router;

beforeEach(() => {
  localStorage.clear();
  api = createTeamApiStub();
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: TeamApiService, useValue: api }],
  });
  router = TestBed.inject(Router);
  vi.spyOn(router, "navigate").mockResolvedValue(true);
});

afterEach(() => vi.restoreAllMocks());

const create = () => TestBed.runInInjectionContext(() => new TeamsPanelComponent());

describe("TeamsPanelComponent", () => {
  it("PANEL-01: lists your teams", async () => {
    const summary = {
      id: TEAM_ID,
      name: "Platform",
      role: "owner" as const,
      memberCount: 2,
      liveSessionCount: 1,
      createdAt: 1,
    };
    api.teams.mockResolvedValue([summary]);
    const c = create();
    await c.load();
    expect(c.teams()).toEqual([summary]);
    expect(c.loading()).toBe(false);
  });

  it("PANEL-02: a failed load can be retried", async () => {
    api.teams.mockRejectedValueOnce(new ApiError(0, "network", "Offline"));
    const c = create();
    await c.load();
    expect(c.loadError()).toBe("Offline");
    api.teams.mockResolvedValue([]);
    await c.load();
    expect(c.loadError()).toBeNull();
  });

  it("PANEL-03: creating a team opens it", async () => {
    api.createTeam.mockResolvedValue({
      team: teamDetail(),
      invite: { token: "tok", path: "/join/tok", createdAt: 5 },
    });
    const c = create();
    c.newName.set("  Platform ");
    await c.create();
    expect(api.createTeam).toHaveBeenCalledWith("Platform");
    expect(router.navigate).toHaveBeenCalledWith(["/team", TEAM_ID]);
  });

  it("PANEL-04: a blank name does nothing; a refused one says why", async () => {
    const c = create();
    await c.create();
    expect(api.createTeam).not.toHaveBeenCalled();
    api.createTeam.mockRejectedValue(
      new ApiError(400, "bad_request", "Name must be 1–60 characters"),
    );
    c.newName.set("x");
    await c.create();
    expect(c.createError()).toBe("Name must be 1–60 characters");
    expect(c.creating()).toBe(false);
  });

  it("PANEL-05: rows show Owner or Admin; plain members have no badge", async () => {
    const row = { name: "T", memberCount: 2, liveSessionCount: 0, createdAt: 1 };
    api.teams.mockResolvedValue([
      { ...row, id: "a", name: "A", role: "owner" },
      { ...row, id: "b", name: "B", role: "admin" },
      { ...row, id: "c", name: "C", role: "member" },
    ]);
    const fixture = TestBed.createComponent(TeamsPanelComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const rows = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll(".team"));
    expect(rows.map((r) => r.querySelector("wa-badge")?.textContent?.trim() ?? null)).toEqual([
      "Owner",
      "Admin",
      null,
    ]);
    fixture.destroy();
  });
});
