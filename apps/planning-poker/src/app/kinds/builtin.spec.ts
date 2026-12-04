import { describe, expect, it } from "vitest";
import { BUILTIN_KINDS, BUILTIN_VOTING_IDS, CONFIDENCE_KIND_ID, POINTS_KIND_ID } from "./builtin";
import { POINTS } from "./core";
import { loadPluginKinds } from "./registry";

describe("BUILTIN_KINDS", () => {
  it("BUILTIN-01: point voting and the confidence check first, then every plugin kind a room offers", async () => {
    expect(BUILTIN_KINDS[0]).toEqual({ id: POINTS.id, title: POINTS.title });
    expect(POINTS_KIND_ID).toBe(POINTS.id);
    expect(BUILTIN_KINDS[1]?.id).toBe(CONFIDENCE_KIND_ID);
    const plugins = await loadPluginKinds();
    expect(BUILTIN_KINDS.slice(2)).toEqual(plugins.map(({ id, title }) => ({ id, title })));
  });

  it("BUILTIN-02: the confidence check doesn't count as a voting type", () => {
    expect(BUILTIN_VOTING_IDS).not.toContain(CONFIDENCE_KIND_ID);
    expect(BUILTIN_VOTING_IDS).toHaveLength(BUILTIN_KINDS.length - 1);
  });
});
