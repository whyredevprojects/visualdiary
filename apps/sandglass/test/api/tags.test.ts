import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import type { MeDto, TagDto } from "../../src/shared/api";
import type { TagUsageDto } from "../../src/shared/api/stats";
import { STARTER_TAGS, TAG_NAME_MAX } from "../../src/shared/domain";
import { absences, tags as tagsTable, workDays } from "../../src/worker/db/schema";
import { resetNow, setNow, signUp, type TestClient, userIdOf } from "../helpers";
import { addDay, db, setTrackingSince } from "./stats-fixtures";

afterEach(resetNow);

const H = (h: number, m = 0) => (h * 60 + m) * 60_000;

async function tagsOf(client: TestClient) {
  const list = await client.json<TagDto[]>("GET", "/api/tags");
  const byName = (name: string) => {
    const t = list.find((x) => x.name === name);
    if (!t) throw new Error(`No tag ${name}`);
    return t;
  };
  return { list, byName };
}

describe("creating and editing tags", () => {
  it("creates a tag at the end of the list", async () => {
    const client = await signUp();
    const created = await client.json<TagDto>(
      "POST",
      "/api/tags",
      { name: "  Gym ", color: "tag-3", icon: "dumbbell" },
      201,
    );
    expect(created).toMatchObject({
      name: "Gym",
      color: "tag-3",
      icon: "dumbbell",
      builtin: null,
      archived: false,
      sortOrder: STARTER_TAGS.length,
    });
    const { list } = await tagsOf(client);
    expect(list.at(-1)?.id).toBe(created.id);
  });

  it("validates names, colours and icons", async () => {
    const client = await signUp();
    const ok = { name: "Gym", color: "tag-3", icon: "dumbbell" };
    await client.error("POST", "/api/tags", { ...ok, name: "   " }, 400);
    await client.error("POST", "/api/tags", { ...ok, name: "x".repeat(TAG_NAME_MAX + 1) }, 400);
    await client.error("POST", "/api/tags", { ...ok, color: "#ff0000" }, 400);
    await client.error("POST", "/api/tags", { ...ok, icon: "skull" }, 400);
    await client.error("POST", "/api/tags", { ...ok, extra: 1 }, 400);
    const dup = await client.error("POST", "/api/tags", { ...ok, name: "errand" }, 409);
    expect(dup.error.code).toBe("name_taken");
  });

  it("renames, recolours and changes the icon; Lunch can be renamed", async () => {
    const client = await signUp();
    const { byName } = await tagsOf(client);
    const lunch = byName("Lunch");
    const renamed = await client.json<TagDto>("PATCH", `/api/tags/${lunch.id}`, {
      name: "Midday break",
      color: "tag-2",
      icon: "mug-hot",
    });
    expect(renamed).toMatchObject({ name: "Midday break", builtin: "lunch", color: "tag-2" });
    // Renaming to its own name in another case is fine; to another tag's name is not.
    await client.json("PATCH", `/api/tags/${lunch.id}`, { name: "MIDDAY BREAK" });
    await client.error("PATCH", `/api/tags/${lunch.id}`, { name: "Errand" }, 409);
    await client.error("PATCH", `/api/tags/${lunch.id}`, {}, 400);
  });

  it("archives and unarchives, but never Lunch", async () => {
    const client = await signUp();
    const { byName } = await tagsOf(client);
    const errand = byName("Errand");
    expect(
      (await client.json<TagDto>("PATCH", `/api/tags/${errand.id}`, { archived: true })).archived,
    ).toBe(true);
    // Archived tags stay in the list (history and stats still name them).
    expect((await tagsOf(client)).byName("Errand").archived).toBe(true);
    expect(
      (await client.json<TagDto>("PATCH", `/api/tags/${errand.id}`, { archived: false })).archived,
    ).toBe(false);
    const res = await client.error(
      "PATCH",
      `/api/tags/${byName("Lunch").id}`,
      { archived: true },
      409,
    );
    expect(res.error.code).toBe("builtin");
  });

  it("reorders", async () => {
    const client = await signUp();
    const { list } = await tagsOf(client);
    const ids = list.map((t) => t.id);
    const [first, second] = ids;
    if (!first || !second) throw new Error("starter tags missing");
    const reordered = await client.json<TagDto[]>("PUT", "/api/tags/order", {
      ids: [second, first],
    });
    expect(reordered.map((t) => t.id)).toEqual([second, first, ...ids.slice(2)]);
    expect(reordered.map((t) => t.sortOrder)).toEqual(ids.map((_, i) => i));
    await client.error("PUT", "/api/tags/order", { ids: [first, first] }, 400);
    await client.error("PUT", "/api/tags/order", { ids: ["nope"] }, 400);
  });

  it("scopes every write to the owner", async () => {
    const a = await signUp();
    const b = await signUp();
    const errand = (await tagsOf(a)).byName("Errand");
    await b.error("PATCH", `/api/tags/${errand.id}`, { name: "Mine now" }, 404);
    await b.error("POST", `/api/tags/${errand.id}/merge`, { into: errand.id }, 404);
    await b.error("PUT", "/api/tags/order", { ids: [errand.id] }, 400);
    expect((await tagsOf(a)).byName("Errand").name).toBe("Errand");
  });
});

describe("merging", () => {
  it("repoints absences and shortfalls in one go, then hides the source", async () => {
    setNow("2026-12-02T11:00:00Z");
    const client = await signUp();
    const userId = await userIdOf(client);
    await setTrackingSince(userId, "2026-11-30");
    const { byName } = await tagsOf(client);
    const errand = byName("Errand");
    const personal = byName("Personal");
    const dayId = await addDay(userId, "2026-12-01", {
      segments: [
        ["09:00", "10:00"],
        ["10:30", "12:00"],
      ],
      absences: [{ from: "10:00", to: "10:30", tagId: errand.id }],
      closedAt: "12:00",
      shortfallTagId: errand.id,
    });

    const after = await client.json<TagDto[]>("POST", `/api/tags/${errand.id}/merge`, {
      into: personal.id,
    });
    expect(after.some((t) => t.id === errand.id)).toBe(false);
    const rows = await db().select().from(absences).where(eq(absences.workDayId, dayId)).all();
    expect(rows.map((r) => r.tagId)).toEqual([personal.id]);
    const wd = await db().select().from(workDays).where(eq(workDays.id, dayId)).get();
    expect(wd?.shortfallTagId).toBe(personal.id);
    const source = await db().select().from(tagsTable).where(eq(tagsTable.id, errand.id)).get();
    expect(source?.mergedInto).toBe(personal.id);
    expect(source?.archivedAt).not.toBeNull();

    // The merged tag can't be edited or merged again.
    await client.error("PATCH", `/api/tags/${errand.id}`, { name: "Back" }, 404);
    // Its name is free again.
    await client.json("POST", "/api/tags", { name: "Errand", color: "tag-2", icon: "car" }, 201);
  });

  it("keeps Lunch: it can't be merged away, but others can merge into it", async () => {
    const client = await signUp();
    const { byName } = await tagsOf(client);
    const lunch = byName("Lunch");
    const other = byName("Other");
    const res = await client.error("POST", `/api/tags/${lunch.id}/merge`, { into: other.id }, 409);
    expect(res.error.code).toBe("builtin");
    await client.error("POST", `/api/tags/${other.id}/merge`, { into: other.id }, 400);
    const after = await client.json<TagDto[]>("POST", `/api/tags/${other.id}/merge`, {
      into: lunch.id,
    });
    expect(after.map((t) => t.name)).not.toContain("Other");
    // The lunch allowance still points at Lunch.
    const me = await client.json<MeDto>("GET", "/api/me");
    expect(me.allowances[0]?.tagId).toBe(lunch.id);
  });
});

describe("GET /tags/usage", () => {
  it("counts uses and all-time lost time per tag", async () => {
    setNow("2026-12-02T11:00:00Z");
    const client = await signUp();
    const userId = await userIdOf(client);
    await setTrackingSince(userId, "2026-11-30");
    const me = await client.json<MeDto>("GET", "/api/me");
    const { byName } = await tagsOf(client);
    const lunchAllowanceId = me.allowances[0]?.id ?? "";
    await addDay(userId, "2026-11-30", {
      segments: [
        ["09:00", "12:00"],
        ["12:40", "14:00"],
        ["14:10", "18:00"],
      ],
      absences: [
        { from: "12:00", to: "12:40", tagId: byName("Lunch").id, lunchAllowanceId },
        { from: "14:00", to: "14:10", tagId: byName("Errand").id },
      ],
      closedAt: "18:00",
      shortfallTagId: byName("Family").id,
    });
    const usage = await client.json<TagUsageDto[]>("GET", "/api/tags/usage");
    const by = Object.fromEntries(usage.map((u) => [u.tagId, u]));
    expect(by[byName("Lunch").id]).toMatchObject({ uses: 1, lostMs: H(0, 10) });
    expect(by[byName("Errand").id]).toMatchObject({ uses: 1, lostMs: H(0, 10) });
    expect(by[byName("Family").id]).toMatchObject({ uses: 1, shortfallMs: H(0, 20) });
    expect(by[byName("Other").id]).toBeUndefined();
  });
});
