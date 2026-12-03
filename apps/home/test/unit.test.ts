import { appById } from "@workspace/accounts/apps";
import { describe, expect, it } from "vitest";
import pokerSource from "../../planning-poker/public/favicon.svg?raw";
import sandglassSource from "../../sandglass/public/favicon.svg?raw";
import sprintDiarySource from "../../sprint-diary/public/favicon.svg?raw";
import tidemarkSource from "../../tidemark/public/favicon.svg?raw";
import pokerMark from "../public/tools/poker.svg?raw";
import sandglassMark from "../public/tools/sandglass.svg?raw";
import sprintDiaryMark from "../public/tools/sprintdiary.svg?raw";
import tidemarkMark from "../public/tools/tidemark.svg?raw";
import { pageFor, titleFor } from "../src/shared/pages";
import { TOOLS } from "../src/shared/tools";
import { firstName, initial } from "../src/shared/viewer";

describe("tool registry", () => {
  it("takes names, origins and colours from the suite's app registry", () => {
    for (const tool of TOOLS) {
      const app = appById(tool.id);
      expect(app, tool.id).not.toBeNull();
      expect([tool.name, tool.origin, tool.color, tool.textLight]).toEqual([
        app?.name,
        app?.origin,
        app?.accent,
        app?.accentText,
      ]);
    }
    expect(TOOLS.map((t) => t.name)).toEqual([
      "Planning Poker",
      "Tidemark",
      "Sandglass",
      "Sprint Diary",
    ]);
  });

  it("lists the four tools on their own deskdrawer.work subdomains", () => {
    expect(TOOLS.map((t) => [t.id, t.origin])).toEqual([
      ["poker", "https://poker.deskdrawer.work"],
      ["tidemark", "https://tidemark.deskdrawer.work"],
      ["sandglass", "https://sandglass.deskdrawer.work"],
      ["sprintdiary", "https://sprintdiary.deskdrawer.work"],
    ]);
  });

  it("keeps blurbs to one line", () => {
    for (const tool of TOOLS) expect(tool.blurb.length, tool.id).toBeLessThanOrEqual(60);
  });

  it("uses colours in #rrggbb form", () => {
    for (const tool of TOOLS) {
      for (const c of [tool.color, tool.textLight, tool.textDark]) {
        expect(c, tool.id).toMatch(/^#[0-9a-f]{6}$/);
      }
    }
  });

  it("shows each tool's own favicon, unmodified", () => {
    // public/tools holds copies; this fails when a tool changes its icon.
    expect(pokerMark).toBe(pokerSource);
    expect(tidemarkMark).toBe(tidemarkSource);
    expect(sandglassMark).toBe(sandglassSource);
    expect(sprintDiaryMark).toBe(sprintDiarySource);
    expect(TOOLS.map((t) => t.mark)).toEqual([
      "/tools/poker.svg",
      "/tools/tidemark.svg",
      "/tools/sandglass.svg",
      "/tools/sprintdiary.svg",
    ]);
  });
});

describe("pages", () => {
  it("maps paths to pages", () => {
    expect(pageFor("/")).toBe("home");
    expect(pageFor("/about")).toBe("about");
    expect(pageFor("/about/")).toBe("about");
    expect(pageFor("/privacy")).toBe("privacy");
    expect(pageFor("/terms")).toBe("terms");
    expect(pageFor("/login/x")).toBe("not-found");
  });

  it("titles the signed-in home 'Your drawer'", () => {
    expect(titleFor("home", false)).toBe("Desk Drawer");
    expect(titleFor("home", true)).toBe("Your drawer · Desk Drawer");
    expect(titleFor("about", true)).toBe("About · Desk Drawer");
  });
});

describe("viewer", () => {
  it("uses the first name, or the address when there's no name", () => {
    expect(firstName({ id: "1", name: "Ada Lovelace", email: "ada@example.com" })).toBe("Ada");
    expect(firstName({ id: "1", name: "  ", email: "grace@example.com" })).toBe("grace");
    expect(initial({ id: "1", name: "ada", email: "x@example.com" })).toBe("A");
    expect(initial({ id: "1", name: "", email: "zoe@example.com" })).toBe("Z");
  });
});
