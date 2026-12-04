// The team page's Voting types (team-kinds.ts).
import { type ComponentFixture, TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { beforeEach, describe, expect, it } from "vitest";
import { createTeamApiStub, type TeamApiStub } from "../../testing/team-api-stub";
import { ApiError, TeamApiService } from "../services/team-api.service";
import type { TeamKindSummaryDto } from "../shared/team-api";
import { TeamKindsComponent } from "./team-kinds";

let api: TeamApiStub;
let fixture: ComponentFixture<TeamKindsComponent>;

const builtIn = (id: string, title: string, enabled = true): TeamKindSummaryDto => ({
  id,
  title,
  builtIn: true,
  enabled,
  added: true,
  createdBy: null,
  createdByName: null,
  usable: true,
});
const custom = (n: number, title: string, over: Partial<TeamKindSummaryDto> = {}) => ({
  id: `custom-${String(n).padStart(20, "0")}`,
  title,
  builtIn: false,
  enabled: true,
  added: true,
  createdBy: "user-dana",
  createdByName: "Dana K.",
  usable: true,
  ...over,
});
const KINDS = [
  builtIn("points", "Point voting"),
  builtIn("confidence", "Confidence check", false),
  custom(1, "Triage refinement"),
  custom(2, "Later", { enabled: false }),
];

function render(canManage: boolean, kinds = KINDS) {
  fixture = TestBed.createComponent(TeamKindsComponent);
  fixture.componentRef.setInput("teamId", "team-1");
  fixture.componentRef.setInput("kinds", kinds);
  fixture.componentRef.setInput("canManage", canManage);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}

const rows = (el: HTMLElement) =>
  Array.from(el.querySelectorAll(".rows li .name")).map((n) =>
    (n.textContent ?? "").replace(/\s+/g, " ").trim(),
  );

beforeEach(() => {
  api = createTeamApiStub();
  TestBed.configureTestingModule({
    providers: [provideRouter([]), { provide: TeamApiService, useValue: api }],
  });
  TestBed.overrideComponent(TeamKindsComponent, { set: { imports: [] } });
});

describe("TeamKindsComponent", () => {
  it("TKIND-01: members see what is on, marked Built-in or Custom, without switches", () => {
    const el = render(false);
    expect(rows(el)).toEqual(["Point voting Built-in", "Triage refinement Custom · by Dana K."]);
    expect(el.querySelectorAll("wa-switch")).toHaveLength(0);
  });

  it("TKIND-02: owners and admins see every row with a switch", () => {
    const el = render(true);
    expect(rows(el)).toHaveLength(4);
    const switches = Array.from(el.querySelectorAll("wa-switch"));
    expect(switches.map((s) => (s as unknown as { checked: boolean }).checked)).toEqual([
      true,
      false,
      true,
      false,
    ]);
  });

  it("TKIND-03: a switch turns the type on or off, then the page reloads", async () => {
    render(true);
    api.setTeamKind.mockResolvedValue(undefined);
    let changed = 0;
    fixture.componentInstance.changed.subscribe(() => changed++);
    await fixture.componentInstance.toggle(KINDS[0] as TeamKindSummaryDto, false);
    expect(api.setTeamKind).toHaveBeenCalledWith("team-1", "points", false);
    expect(changed).toBe(1);
  });

  it("TKIND-04: a refusal shows next to the row", async () => {
    render(true);
    api.setTeamKind.mockRejectedValue(
      new ApiError(409, "last_kind", "A team needs at least one voting type on."),
    );
    await fixture.componentInstance.toggle(KINDS[0] as TeamKindSummaryDto, false);
    fixture.detectChanges();
    expect(fixture.componentInstance.errors()["points"]).toBe(
      "A team needs at least one voting type on.",
    );
  });

  it("TKIND-05: View loads the saved JSON and what a room would play", async () => {
    render(false);
    api.teamKind.mockResolvedValue({
      id: KINDS[2]?.id ?? "",
      manifest: {
        schema: 1,
        id: "triage",
        title: "Triage refinement",
        prompt: "",
        options: [
          { value: "a", label: "A" },
          { value: "b", label: "B" },
        ],
        ballot: "radios",
        visibility: "hidden",
        results: { layout: "per-person", stat: "mode" },
      },
      stages: [],
      createdBy: "user-dana",
      createdByName: "Dana K.",
      updatedAt: 5,
    });
    await fixture.componentInstance.view(KINDS[2] as TeamKindSummaryDto);
    const v = fixture.componentInstance.viewing();
    expect(v?.resolved?.id).toBe(KINDS[2]?.id);
    expect(v?.error).toBeNull();
  });
});
