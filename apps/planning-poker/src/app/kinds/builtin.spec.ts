import { describe, expect, it } from "vitest";
import { BUILTIN_IDS, BUILTIN_KINDS, POINTS_KIND_ID } from "./builtin";
import { POINTS } from "./core";
import { loadPluginKinds } from "./registry";

describe("BUILTIN_KINDS", () => {
  it("BUILTIN-01: point voting first, then every plugin kind a room offers", async () => {
    expect(BUILTIN_KINDS[0]).toEqual({ id: POINTS.id, title: POINTS.title });
    expect(POINTS_KIND_ID).toBe(POINTS.id);
    const plugins = await loadPluginKinds();
    expect(BUILTIN_KINDS.slice(1)).toEqual(plugins.map(({ id, title }) => ({ id, title })));
  });

  it("BUILTIN-02: every built-in type counts as a voting type", () => {
    expect(BUILTIN_IDS).toEqual(BUILTIN_KINDS.map((k) => k.id));
  });
});
