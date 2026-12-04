// kind-skill/SKILL.md restates the kind contract in prose, for AI agents that write a kind
// without seeing this repository. These tests keep it from drifting away from the schema: its
// examples must be valid manifests, and it must name every key and limit the schema has.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkManifest,
  KIND_ID,
  KIND_KEYS,
  KIND_LIMITS,
  type KindDef,
  parseKind,
  resolveKind,
} from "../src/app/shared/kind";

const skill = readFileSync(join(import.meta.dirname, "../kind-skill/SKILL.md"), "utf8");
/** The text of every ```json block: the skill keeps those for complete manifests. */
const blocks = Array.from(skill.matchAll(/^```json\n([\s\S]*?)^```$/gm), ([, text]) => text ?? "");
const examples = blocks.flatMap((text) => {
  const checked = checkManifest(JSON.parse(text));
  return checked.problems ? [] : [checked.kind];
});

describe("kind-skill/SKILL.md", () => {
  it("SKILL-01: is a skill: front matter with its name and when to use it", () => {
    expect(skill).toMatch(/^---\nname: voting-kind\ndescription: \S.*\n---\n/);
  });

  it("SKILL-02: every JSON example is a manifest the check accepts", () => {
    expect(blocks.length).toBeGreaterThanOrEqual(3);
    for (const text of blocks) {
      expect(checkManifest(JSON.parse(text)).problems, text).toBeNull();
      expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(KIND_LIMITS.bytes);
    }
    const ids = examples.map((kind) => kind.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("SKILL-03: every example is playable: it resolves to a kind a room accepts", () => {
    // A stage the skill doesn't show stands in as a copy of a stage-less example
    const plain = examples.find((kind) => !kind.next);
    const find = (id: string): KindDef | undefined =>
      examples.find((kind) => kind.id === id) ?? (plain && { ...plain, id });
    for (const example of examples) {
      const resolved = resolveKind(example, find);
      expect(resolved, example.id).not.toBeNull();
      expect(parseKind(JSON.parse(JSON.stringify(resolved))), example.id).toEqual(resolved);
    }
  });

  it("SKILL-04: names every key a kind may have", () => {
    // As `key` in the text, or as "key": in a snippet
    const named = (key: string): boolean =>
      skill.includes(`\`${key}\``) || skill.includes(`"${key}":`);
    expect(
      Object.values(KIND_KEYS)
        .flat()
        .filter((key) => !named(key)),
    ).toEqual([]);
  });

  it("SKILL-05: states every limit, and the pattern of an id", () => {
    const stale = Object.entries(KIND_LIMITS).filter(
      ([name, value]) => !skill.includes(`| \`${name}\` | ${value} |`),
    );
    expect(stale).toEqual([]);
    expect(skill).toContain(`\`${KIND_ID.source}\``);
  });
});
