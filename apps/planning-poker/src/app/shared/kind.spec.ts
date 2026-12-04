import { describe, expect, it } from "vitest";
import {
  checkManifest,
  closesNow,
  isAnonymous,
  KIND_LIMITS,
  type KindDef,
  missingSettings,
  nextKind,
  optionLabels,
  optionsOf,
  parseKind,
  parseSettings,
  parseVote,
  promptOf,
  type ResolvedKind,
  resolveKind,
  summarize,
} from "./kind";

/** A small kind of each sort, as manifests. */
const SIZE = {
  schema: 1,
  id: "size",
  title: "Size",
  prompt: "How big?",
  options: [
    { value: "s", label: "Small", weight: 1 },
    { value: "l", label: "Large", weight: 4 },
    { value: "?", label: "Not sure" },
  ],
  ballot: "cards",
  reclickClears: true,
  defaultValue: "?",
  visibility: "hidden",
  results: { layout: "per-person", stat: "mean", celebrate: "unanimous" },
};
const MOOD = {
  schema: 1,
  id: "mood",
  title: "Mood",
  prompt: "",
  options: [
    { value: "up", label: "Up", icon: "🟢" },
    { value: "down", label: "Down", icon: "🔴" },
  ],
  ballot: "radios",
  visibility: "live",
  results: { layout: "per-person", stat: "mode" },
};
const POLL = {
  schema: 1,
  id: "poll",
  title: "Poll",
  prompt: "{question}",
  settings: [
    { key: "question", label: "Question", type: "text" },
    { key: "link", label: "Link", type: "url", optional: true, placeholder: "https://…" },
    { key: "choices", label: "Choice", type: "list", min: 2, max: 3 },
    { key: "secret", label: "Anonymous", type: "checkbox" },
  ],
  options: { fromSetting: "choices" },
  ballot: "radios",
  visibility: "hidden",
  anonymous: { whenSetting: "secret" },
  results: { layout: "per-option", stat: "none" },
};
const GATE = {
  schema: 1,
  id: "gate",
  title: "Gate",
  prompt: "Small?",
  options: [
    { value: "yes", label: "Yes" },
    { value: "no", label: "No" },
  ],
  ballot: "radios",
  visibility: "hidden",
  results: { layout: "per-person", stat: "none" },
  closeWhen: "all-answered",
  record: false,
  next: [
    { when: { all: "yes" }, kind: "size" },
    { when: { any: "no" }, kind: "mood" },
  ],
};

/** Closes early once everyone said yes, or when its countdown runs out. */
const TIMED = {
  ...GATE,
  id: "timed",
  defaultValue: "no",
  closeWhen: { all: "yes" },
  timer: { seconds: 60 },
  record: undefined,
  next: undefined,
};

function manifest(raw: unknown): KindDef {
  const checked = checkManifest(raw);
  if (checked.problems) throw new Error(checked.problems.join("; "));
  return checked.kind;
}

function resolved(raw: unknown, others: unknown[] = []): ResolvedKind {
  const all = [raw, ...others].map(manifest);
  const kind = resolveKind(all[0], (id) => all.find((k) => k.id === id));
  if (!kind) throw new Error("does not resolve");
  return kind;
}

const problemsOf = (raw: unknown): string[] => checkManifest(raw).problems ?? [];

const GARBAGE: unknown[] = [
  undefined,
  null,
  0,
  1,
  NaN,
  "",
  "s",
  true,
  [],
  [1],
  {},
  { schema: 2 },
  { value: "s" },
  () => "s",
  Symbol("s"),
  1n,
];

describe("checkManifest", () => {
  it.each([SIZE, MOOD, POLL, GATE])("KIND-01: accepts a valid manifest ($id)", (raw) => {
    expect(problemsOf(raw)).toEqual([]);
    // What comes out is the manifest, key for key
    expect(manifest(raw)).toEqual(raw);
  });

  it("KIND-01b: accepts a timer and closeWhen { all }, with or without next", () => {
    const { record: _, next: __, ...plain } = TIMED;
    expect(manifest(TIMED)).toEqual(plain);
    expect(problemsOf({ ...GATE, closeWhen: { all: "yes" } })).toEqual([]);
    for (const seconds of [KIND_LIMITS.timerMin, KIND_LIMITS.timerMax]) {
      expect(problemsOf({ ...TIMED, timer: { seconds } })).toEqual([]);
    }
  });

  it("KIND-02: drops what only repeats the defaults", () => {
    const kind = manifest({ ...MOOD, reclickClears: false, record: true });
    expect(kind).toEqual(MOOD);
  });

  it.each([
    [{ ...SIZE, schema: 2 }, '"schema" must be 1'],
    [{ ...SIZE, id: "Size" }, '"id" must be'],
    [{ ...SIZE, id: "s" }, '"id" must be'],
    [{ ...SIZE, title: "" }, '"title" must be'],
    [{ ...SIZE, title: "x".repeat(KIND_LIMITS.title + 1) }, '"title" must be'],
    [{ ...SIZE, title: " Size" }, '"title" must be'],
    [{ ...SIZE, prompt: 5 }, '"prompt" must be'],
    [{ ...SIZE, prompt: "{story}" }, '{story} must name a "text" setting'],
    [{ ...SIZE, options: [SIZE.options[0]] }, '"options" must be a list of 2 to 24'],
    [{ ...SIZE, options: "s,l" }, '"options" must be'],
    [{ ...SIZE, options: [SIZE.options[0], SIZE.options[0], SIZE.options[2]] }, "appears twice"],
    [{ ...MOOD, options: [{ value: "up" }, MOOD.options[1]] }, "options[0].label must be"],
    [{ ...MOOD, options: [{ ...MOOD.options[0], icon: "x".repeat(9) }, MOOD.options[1]] }, "icon"],
    [{ ...MOOD, options: [{ ...MOOD.options[0], weight: "1" }, MOOD.options[1]] }, "weight"],
    [{ ...SIZE, options: { fromSetting: "choices" } }, '"options" must be'],
    [{ ...SIZE, ballot: "dropdown" }, '"ballot" must be'],
    [{ ...SIZE, reclickClears: "yes" }, '"reclickClears" must be'],
    [{ ...SIZE, defaultValue: "xl" }, '"defaultValue" must be'],
    [{ ...POLL, defaultValue: "a" }, '"defaultValue" must be'],
    [{ ...SIZE, visibility: "public" }, '"visibility" must be'],
    [{ ...MOOD, results: { layout: "per-person", stat: "mean" } }, 'needs options with a "weight"'],
    [{ ...MOOD, results: { layout: "grid", stat: "mode" } }, '"results.layout" must be'],
    [{ ...MOOD, results: { layout: "per-person", stat: "median" } }, '"results.stat" must be'],
    [{ ...MOOD, results: "mode" }, '"results" must be an object'],
    [{ ...SIZE, results: { ...SIZE.results, celebrate: "always" } }, '"results.celebrate"'],
    [{ ...POLL, anonymous: { whenSetting: "question" } }, '"anonymous" must be'],
    [{ ...POLL, visibility: "live" }, '"anonymous" needs "visibility": "hidden"'],
    [
      { ...POLL, settings: [...POLL.settings, POLL.settings[0]] },
      'setting "question" appears twice',
    ],
    [{ ...POLL, settings: [{ key: "Q", label: "Q", type: "text" }] }, "key must be"],
    [{ ...POLL, settings: [{ key: "q", label: "Q", type: "number" }] }, "type must be"],
    [{ ...POLL, settings: [{ key: "choices", label: "C", type: "list", min: 3, max: 2 }] }, "min"],
    [{ ...POLL, settings: [{ key: "choices", label: "C", type: "list", min: 2, max: 99 }] }, "max"],
    [{ ...POLL, settings: [] }, '"settings" must be a list of 1 to 6'],
    [{ ...GATE, closeWhen: "timeout" }, '"closeWhen" must be "all-answered" or { "all"'],
    [{ ...GATE, closeWhen: { all: "maybe" } }, '"closeWhen" must be'],
    [{ ...GATE, closeWhen: { any: "yes" } }, '"closeWhen" has an unknown key "any"'],
    [{ ...GATE, closeWhen: {} }, '"closeWhen" must be'],
    [{ ...POLL, closeWhen: { all: "a" } }, '"closeWhen" must be'],
    [{ ...TIMED, closeWhen: undefined }, '"timer" needs "closeWhen"'],
    [{ ...TIMED, timer: { seconds: 9 } }, '"timer.seconds" must be a whole number from 10 to 600'],
    [{ ...TIMED, timer: { seconds: 601 } }, '"timer.seconds" must be'],
    [{ ...TIMED, timer: { seconds: 30.5 } }, '"timer.seconds" must be'],
    [{ ...TIMED, timer: { seconds: "60" } }, '"timer.seconds" must be'],
    [{ ...TIMED, timer: 60 }, '"timer" must be an object'],
    [{ ...TIMED, timer: { seconds: 60, autostart: true } }, '"timer" has an unknown key'],
    [{ ...GATE, closeWhen: undefined }, '"next" needs "closeWhen"'],
    [{ ...GATE, record: "no" }, '"record" must be'],
    [{ ...GATE, next: [] }, '"next" must be a list of 1 to 4'],
    [{ ...GATE, next: [{ kind: "Size" }] }, "next[0].kind must be the id of a kind"],
    [{ ...GATE, next: [{ when: { all: "maybe" }, kind: "size" }] }, "next[0].when must be"],
    [
      { ...GATE, next: [{ when: { all: "yes", any: "no" }, kind: "size" }] },
      "next[0].when must be",
    ],
  ])("KIND-03: reports what is wrong (%#)", (raw, problem) => {
    const problems = problemsOf(raw);
    expect(problems.join("\n")).toContain(problem);
  });

  it("KIND-04: reports every problem at once", () => {
    expect(problemsOf({ ...SIZE, id: "X", title: "", ballot: "?" }).length).toBe(3);
  });

  it.each([
    [{ ...SIZE, colour: "red" }, 'the kind has an unknown key "colour"'],
    [{ ...MOOD, options: [{ ...MOOD.options[0], wieght: 1 }, MOOD.options[1]] }, '"wieght"'],
    [{ ...POLL, settings: [{ ...POLL.settings[0], required: true }] }, '"required"'],
    [{ ...MOOD, results: { ...MOOD.results, sort: "name" } }, '"sort"'],
    [{ ...POLL, anonymous: { whenSetting: "secret", always: true } }, '"always"'],
    [{ ...GATE, next: [{ kind: "size", otherwise: "x" }] }, '"otherwise"'],
  ])("KIND-05: a manifest may not have keys the schema doesn't know (%#)", (raw, problem) => {
    expect(problemsOf(raw).join("\n")).toContain(problem);
    // A room's stored kind may: a newer client wrote it
    expect(parseKind({ ...MOOD, colour: "red" })).toEqual(MOOD);
  });

  it.each(GARBAGE)("KIND-06: garbage is not a kind (%#)", (raw) => {
    expect(checkManifest(raw).problems).not.toBeNull();
    expect(parseKind(raw)).toBeNull();
  });
});

describe("resolveKind / parseKind", () => {
  it("KIND-07: inlines the kinds that `next` names", () => {
    const gate = resolved(GATE, [SIZE, MOOD]);
    expect(gate.next?.map((rule) => rule.kind.id)).toEqual(["size", "mood"]);
    expect(gate.next?.[0]).toEqual({ when: { all: "yes" }, kind: SIZE });
    // What a room stores reads back as it was written
    expect(parseKind(JSON.parse(JSON.stringify(gate)))).toEqual(gate);
  });

  it("KIND-08: a kind without `next` resolves to itself", () => {
    expect(resolved(SIZE)).toEqual(SIZE);
  });

  it("KIND-09: no kind when a target is missing", () => {
    expect(resolveKind(manifest(GATE), () => undefined)).toBeNull();
  });

  it("KIND-10: no kind for a loop or a chain that is too long", () => {
    const loop = manifest({ ...GATE, next: [{ kind: "gate" }] });
    expect(resolveKind(loop, () => loop)).toBeNull();

    const link = (id: string, to: string) => manifest({ ...GATE, id, next: [{ kind: to }] });
    const chain = [link("aa", "bb"), link("bb", "cc"), link("cc", "size"), manifest(SIZE)];
    const find = (id: string) => chain.find((k) => k.id === id);
    expect(resolveKind(chain[1], find)?.next?.[0].kind.next?.[0].kind.id).toBe("size");
    expect(resolveKind(chain[0], find)).toBeNull();
  });

  it("KIND-11: a stored kind nested deeper than the limit is refused", () => {
    const wrap = (kind: unknown) => ({ ...GATE, next: [{ kind }] });
    expect(parseKind(wrap(wrap(SIZE)))).not.toBeNull();
    expect(parseKind(wrap(wrap(wrap(SIZE))))).toBeNull();
  });

  it("KIND-12: a stored kind with a broken nested kind is refused whole", () => {
    expect(parseKind({ ...GATE, next: [{ kind: { ...SIZE, ballot: "?" } }] })).toBeNull();
    expect(parseKind({ ...GATE, next: [{ kind: "size" }] })).toBeNull();
  });
});

describe("a round's settings", () => {
  const poll = resolved(POLL);

  it("KIND-13: parseSettings keeps what fits the kind's fields", () => {
    const stored = {
      question: "Lunch?",
      link: 5,
      choices: ["Pizza", 7, " Sushi ", "Tacos", "Soup"],
      secret: true,
      extra: "x",
    };
    expect(parseSettings(poll, stored)).toEqual({
      question: "Lunch?",
      // Cut to the field's maximum; what isn't text becomes a blank
      choices: ["Pizza", "", " Sushi "],
      secret: true,
    });
  });

  it("KIND-14: parseSettings cuts overlong values", () => {
    const settings = parseSettings(poll, { question: "q".repeat(500), choices: ["c".repeat(99)] });
    expect(settings["question"]).toHaveLength(KIND_LIMITS.text);
    expect(settings["choices"]).toEqual(["c".repeat(KIND_LIMITS.value)]);
  });

  it.each(GARBAGE)("KIND-15: parseSettings makes nothing of garbage (%#)", (raw) => {
    expect(parseSettings(poll, raw)).toEqual({});
    expect(parseSettings(poll, { link: raw, secret: raw === true ? 1 : raw })).toEqual(
      raw === "s" ? { link: "s" } : {},
    );
  });

  it("KIND-16: options from a list setting: trimmed, no blanks, no repeats", () => {
    const settings = parseSettings(poll, { choices: [" Pizza ", "", "Pizza"] });
    expect(optionsOf(poll, settings)).toEqual([{ value: "Pizza", label: "Pizza" }]);
    expect(optionsOf(poll, {})).toEqual([]);
    expect(optionsOf(resolved(SIZE), {})).toEqual(SIZE.options);
  });

  it("KIND-17: missingSettings names what still has to be filled in", () => {
    expect(missingSettings(poll, {})).toEqual(["Question", "Choice"]);
    expect(missingSettings(poll, { question: "  ", choices: ["A", "A"] })).toEqual([
      "Question",
      "Choice",
    ]);
    expect(missingSettings(poll, { question: "Q", choices: ["A", "B"] })).toEqual([]);
    expect(missingSettings(resolved(SIZE), {})).toEqual([]);
  });

  it("KIND-18: promptOf fills in the placeholders", () => {
    expect(promptOf(poll, { question: "Lunch?" })).toBe("Lunch?");
    expect(promptOf(poll, {})).toBe("");
    expect(promptOf(resolved(SIZE), {})).toBe("How big?");
  });

  it("KIND-19: isAnonymous follows the kind's checkbox", () => {
    expect(isAnonymous(poll, { secret: true })).toBe(true);
    expect(isAnonymous(poll, {})).toBe(false);
    expect(isAnonymous(resolved(SIZE), { secret: true })).toBe(false);
  });
});

describe("parseVote", () => {
  const size = resolved(SIZE);
  const poll = resolved(POLL);

  it("KIND-20: a vote is one of the round's options", () => {
    expect(parseVote(size, {}, "s")).toBe("s");
    expect(parseVote(size, {}, "S")).toBeNull();
    expect(parseVote(poll, { choices: ["A", "B"] }, "A")).toBe("A");
    // The room took the option away: the vote no longer counts
    expect(parseVote(poll, { choices: ["B", "C"] }, "A")).toBeNull();
  });

  it.each(GARBAGE.filter((g) => g !== "s"))("KIND-21: garbage is not a vote (%#)", (raw) => {
    expect(parseVote(size, {}, raw)).toBeNull();
    expect(parseVote(poll, {}, raw)).toBeNull();
  });

  it("KIND-22: optionLabels maps votes to what the round shows", () => {
    expect(optionLabels(resolved(MOOD), {})).toEqual({ up: "🟢 Up", down: "🔴 Down" });
    expect(optionLabels(poll, { choices: ["A"] })).toEqual({ A: "A" });
  });
});

describe("summarize", () => {
  const size = resolved(SIZE);
  const mood = resolved(MOOD);
  const poll = resolved(POLL);

  it.each([
    [["s", "l"], "2.5", "Avg: 2.5"],
    [["s", "s", "l"], "2", "Avg: 2"],
    [["l", "l", "s"], "3", "Avg: 3"],
    [["s", "?"], "1", "Avg: 1"],
    [["?"], "", "No numeric votes"],
    [[], "", "No numeric votes"],
    [["xl", 4, null], "", "No numeric votes"],
  ])("KIND-23: mean of %o", (votes, outcome, line) => {
    expect(summarize(size, {}, votes)).toMatchObject({ outcome, line });
  });

  it("KIND-24: a mean is rounded to one decimal", () => {
    expect(summarize(size, {}, ["s", "s", "l"]).outcome).toBe("2");
    expect(summarize(size, {}, ["s", "l", "l"]).outcome).toBe("3");
    const [small, large, unsure] = SIZE.options;
    const thirds = resolved({ ...SIZE, options: [small, { ...large, weight: 2 }, unsure] });
    expect(summarize(thirds, {}, ["s", "s", "l"]).line).toBe("Avg: 1.3");
  });

  it.each([
    [["up", "up", "down"], "🟢 Up", "🟢 Up (2 of 3)"],
    [["up", "down"], "🟢 Up, 🔴 Down", "Tie: 🟢 Up, 🔴 Down (1 each)"],
    [["down", "sideways"], "🔴 Down", "🔴 Down (1 of 1)"],
    [[], "", "No votes"],
  ])("KIND-25: mode of %o", (votes, outcome, line) => {
    expect(summarize(mood, {}, votes)).toEqual({ outcome, line, celebrate: false });
  });

  it("KIND-26: no statistic: the number of votes", () => {
    const settings = { choices: ["A", "B"] };
    expect(summarize(poll, settings, ["A", "B", "C"]).line).toBe("2 votes");
    expect(summarize(poll, settings, ["A"]).line).toBe("1 vote");
    expect(summarize(poll, {}, ["A"])).toEqual({ outcome: "", line: "0 votes", celebrate: false });
  });

  it.each([
    [["s", "s"], true],
    [["s", "s", "?"], true],
    [["s"], false],
    [["s", "l"], false],
    [["?", "?"], false],
    [[], false],
  ])("KIND-27: celebrates %o: %s", (votes, celebrate) => {
    expect(summarize(size, {}, votes).celebrate).toBe(celebrate);
  });

  it("KIND-28: only a kind that asks for it celebrates", () => {
    expect(summarize(mood, {}, ["up", "up"]).celebrate).toBe(false);
    const cheer = resolved({ ...MOOD, results: { ...MOOD.results, celebrate: "unanimous" } });
    // Without weights every option counts
    expect(summarize(cheer, {}, ["up", "up"]).celebrate).toBe(true);
    expect(summarize(cheer, {}, ["up", "down"]).celebrate).toBe(false);
  });
});

describe("closesNow", () => {
  const timed = resolved(TIMED);
  const gate = resolved(GATE, [SIZE, MOOD]);

  it.each([
    [["yes", "yes"], true],
    [["yes", "no"], false],
    [["yes", undefined], false],
    [[], false],
  ])("KIND-31: closeWhen { all: yes } after %o: %s", (votes, closes) => {
    expect(closesNow(timed, votes)).toBe(closes);
  });

  it.each([
    [["yes", "no"], true],
    [["yes", undefined], false],
    [[], false],
  ])("KIND-32: all-answered after %o: %s", (votes, closes) => {
    expect(closesNow(gate, votes)).toBe(closes);
  });

  it("KIND-33: a kind without closeWhen never closes by itself", () => {
    expect(closesNow(resolved(SIZE), ["s"])).toBe(false);
  });

  it("KIND-34: a stored kind keeps its timer and closeWhen { all }", () => {
    expect(parseKind(JSON.parse(JSON.stringify(timed)))).toEqual(timed);
  });
});

describe("nextKind", () => {
  const gate = resolved(GATE, [SIZE, MOOD]);

  it.each([
    [["yes", "yes"], "size"],
    [["yes", "no"], "mood"],
    [["no"], "mood"],
    [[], undefined],
  ])("KIND-29: after %o comes %s", (votes, id) => {
    expect(nextKind(gate, votes)?.id).toBe(id);
  });

  it("KIND-30: a rule without a condition always matches; the first match wins", () => {
    const either = resolved({ ...GATE, next: [{ kind: "mood" }, { kind: "size" }] }, [SIZE, MOOD]);
    expect(nextKind(either, [])?.id).toBe("mood");
    expect(nextKind(resolved(SIZE), ["s"])).toBeNull();
  });
});
