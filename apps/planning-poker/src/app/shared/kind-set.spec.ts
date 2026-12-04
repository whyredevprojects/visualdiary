// checkKindSet (kind.ts): the set rules shared by scripts/check-plugins.ts, the Worker and the
// voting type editor. It reports findings, which each caller words for itself.
import { describe, expect, it } from "vitest";
import { CUSTOM_KIND_PREFIX, checkKindSet, checkManifest, type KindDef } from "./kind";

const kind = (id: string, next?: string[]): KindDef => {
  const checked = checkManifest({
    schema: 1,
    id,
    title: id,
    prompt: "",
    options: [
      { value: "a", label: "A" },
      { value: "b", label: "B" },
    ],
    ballot: "radios",
    visibility: "hidden",
    results: { layout: "per-person", stat: "mode" },
    ...(next ? { closeWhen: "all-answered", next: next.map((k) => ({ kind: k })) } : {}),
  });
  if (checked.problems) throw new Error(checked.problems.join("; "));
  return checked.kind;
};

const RESERVED = ["points", "core-two"];

describe("checkKindSet", () => {
  it("SET-01: a set of unique kinds whose next rules resolve has no findings", () => {
    expect(checkKindSet([kind("aa", ["bb"]), kind("bb", ["cc"]), kind("cc")], RESERVED)).toEqual(
      [],
    );
    expect(checkKindSet([], RESERVED)).toEqual([]);
  });

  it("SET-02: reserved ids, the custom- prefix and repeated ids are refused, by index", () => {
    const findings = checkKindSet(
      [kind("points"), kind(`${CUSTOM_KIND_PREFIX}x`), kind("aa"), kind("aa")],
      RESERVED,
    );
    expect(findings).toEqual([
      { index: 0, problem: "reserved" },
      { index: 1, problem: "prefix" },
      { index: 3, problem: "taken" },
    ]);
  });

  it("SET-03: a next rule naming no kind of the set is missing, one finding per rule", () => {
    expect(checkKindSet([kind("aa", ["zz", "bb", "zz"]), kind("bb")], RESERVED)).toEqual([
      { index: 0, problem: "missing", rule: 0, id: "zz" },
      { index: 0, problem: "missing", rule: 2, id: "zz" },
    ]);
  });

  it("SET-04: a kind refused for its id is out of the set: naming it is missing", () => {
    expect(checkKindSet([kind("aa", ["points"]), kind("points")], RESERVED)).toEqual([
      { index: 1, problem: "reserved" },
      { index: 0, problem: "missing", rule: 0, id: "points" },
    ]);
  });

  it("SET-05: chains longer than the depth, and loops, are reported once each", () => {
    const deep = [kind("aa", ["bb"]), kind("bb", ["cc"]), kind("cc", ["dd"]), kind("dd")];
    expect(checkKindSet(deep, RESERVED)).toEqual([{ index: 0, problem: "chain" }]);
    expect(checkKindSet([kind("aa", ["aa"])], RESERVED)).toEqual([{ index: 0, problem: "chain" }]);
  });

  it("SET-06: id findings come first, then the others, each in list order", () => {
    const findings = checkKindSet(
      [kind("aa", ["zz"]), kind("core-two"), kind("bb", ["bb"])],
      RESERVED,
    );
    expect(findings.map((f) => [f.index, f.problem])).toEqual([
      [1, "reserved"],
      [0, "missing"],
      [2, "chain"],
    ]);
  });

  it("SET-07: two rules naming the same kind, and kinds named by several others, are fine", () => {
    const set = [kind("aa", ["cc", "cc"]), kind("bb", ["cc"]), kind("cc")];
    expect(checkKindSet(set, RESERVED)).toEqual([]);
  });

  it("SET-08: of two kinds with one id, the first is the set's: rules resolve against it", () => {
    // The second "bb" would make the chain too long; the first doesn't
    const set = [
      kind("aa", ["bb"]),
      kind("bb"),
      kind("bb", ["cc"]),
      kind("cc", ["dd"]),
      kind("dd"),
    ];
    expect(checkKindSet(set, RESERVED)).toEqual([{ index: 2, problem: "taken" }]);
  });

  it("SET-09: with nothing reserved, only the prefix and repeats are refused", () => {
    expect(checkKindSet([kind("points"), kind(`${CUSTOM_KIND_PREFIX}a`)], [])).toEqual([
      { index: 1, problem: "prefix" },
    ]);
  });
});
