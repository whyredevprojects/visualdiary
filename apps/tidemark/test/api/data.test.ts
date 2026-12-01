import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { EntryDto, JottingDto, MeDto, TodayDto } from "../../src/shared/api";
import { resetNow, saveEntry, setNow, signUp, userIdOf } from "../helpers";

beforeEach(() => setNow("2026-11-30T12:00:00Z"));
afterEach(resetNow);

async function journal() {
  const c = await signUp("Exporter");
  await saveEntry(c, "2026-11-27", "evening", {
    wentWell: "Shipped the export fix",
    didntGo: "Slack ate the afternoon",
    doDifferently: "Protect focus time",
    feel: 4,
    intentionOutcome: "held",
  });
  await saveEntry(c, "2026-11-30", "morning", {
    form: "short",
    wentWell: "",
    doDifferently: "Focus hour after lunch",
  });
  await c.json("PUT", "/api/reviews/week/2026-W48", {
    answers: ["The fix landed", "Slack", "Mornings work", "Ask early"],
    status: "done",
  });
  await c.json("PUT", `/api/jottings/${crypto.randomUUID()}`, { text: "Standup ran long" }, 201);
  await c.json(
    "PUT",
    `/api/jottings/${crypto.randomUUID()}`,
    { text: "Quiet Sunday\nthinking about work", occurredAt: Date.parse("2026-11-29T16:05:00Z") },
    201,
  );
  return c;
}

describe("export", () => {
  it("downloads everything as JSON", async () => {
    const c = await journal();
    const res = await c.request("GET", "/api/export?format=json");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="tidemark-2026-11-30.json"',
    );
    const body = (await res.json()) as {
      format: string;
      version: number;
      account: { email: string };
      entries: EntryDto[];
      jottings: JottingDto[];
      reviews: unknown[];
      settings: { timeZone: string };
    };
    expect(body.format).toBe("tidemark-export");
    expect(body.version).toBe(2);
    expect(body.jottings.map((j) => [j.date, j.localTime, j.text])).toEqual([
      ["2026-11-29", "16:05", "Quiet Sunday\nthinking about work"],
      ["2026-11-30", "12:00", "Standup ran long"],
    ]);
    expect(body.jottings[0]).not.toHaveProperty("userId");
    expect(body.account.email).toBe(c.email.toLowerCase());
    expect(body.entries.map((e) => `${e.date}:${e.type}`)).toEqual([
      "2026-11-27:evening",
      "2026-11-30:morning",
    ]);
    expect(body.reviews).toHaveLength(1);
    expect(body.settings.timeZone).toBe("UTC");
    // JSON is the default.
    expect((await c.request("GET", "/api/export")).headers.get("content-type")).toMatch(/json/);
  });

  it("downloads readable Markdown with the prompts", async () => {
    const c = await journal();
    const res = await c.request("GET", "/api/export?format=markdown");
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("content-disposition")).toBe(
      'attachment; filename="tidemark-2026-11-30.md"',
    );
    const md = await res.text();
    expect(md).toContain("# Tidemark journal");
    expect(md).toContain("### Friday 2026-11-27");
    expect(md).toContain("#### Evening (written later)");
    expect(md).toContain("**What went well today?**\n\nShipped the export fix");
    expect(md).toContain("Intention: Held to it");
    expect(md).toContain("How the day felt: 4 of 5");
    expect(md).toContain("**Today's intention**\n\nFocus hour after lunch");
    // Jottings sit between the morning and the evening; a jotting-only day gets a heading.
    expect(md).toContain(
      "#### Morning\n\n**Today's intention**\n\nFocus hour after lunch\n\n#### Jottings\n\n- 12:00 Standup ran long",
    );
    expect(md).toContain(
      "### Sunday 2026-11-29\n\n#### Jottings\n\n- 16:05 Quiet Sunday\n  thinking about work",
    );
    expect(md).toContain("## Weekly reviews");
    expect(md).toContain("### 23–29 Nov 2026 (2026-W48)");
    expect(md).toContain("**What pattern do you notice?**\n\nMornings work");
    // Newest day first.
    expect(md.indexOf("2026-11-30")).toBeLessThan(md.indexOf("2026-11-27"));
    await c.error("GET", "/api/export?format=pdf", undefined, 400);
  });
});

describe("delete all data", () => {
  it("removes every Tidemark row for the user and keeps the account", async () => {
    const c = await journal();
    const id = await userIdOf(c);
    expect((await c.request("DELETE", "/api/data")).status).toBe(204);

    const tables = [
      "settings",
      "entries",
      "reviews",
      "review_skips",
      "jottings",
      "push_subscriptions",
      "nudge_log",
      "coach_credentials",
      "coach_notes",
      "experiments",
      "experiment_checkins",
      "themes",
      "memories",
      "safety_events",
      "talk_to_suggestions",
      "coach_usage",
    ];
    for (const table of tables) {
      const row = await env.DB.prepare(`select count(*) as n from ${table} where user_id = ?`)
        .bind(id)
        .first<{ n: number }>();
      expect({ table, n: row?.n }).toEqual({ table, n: 0 });
    }
    // The shared account still works; Tidemark starts fresh.
    const me = await c.json<MeDto>("GET", "/api/me");
    expect(me.user.email).toBe(c.email.toLowerCase());
    expect((await c.json<TodayDto>("GET", "/api/today")).firstRun).toBe(true);
    const user = await env.ACCOUNTS_DB.prepare("select id from users where id = ?")
      .bind(id)
      .first();
    expect(user).not.toBeNull();
  });
});
