// A voting kind: what people choose between, how the choices are shown and summed up, and what
// happens when the round closes. A kind is data (schema 1): core kinds live in
// src/app/kinds/core, plugin kinds in apps/planning-poker/plugins/<id>/kind.json.
//
// Shared by the Angular client, the Durable Object (party/server.ts) and
// scripts/check-plugins.ts, which Node runs as it is: keep this file free of imports and of
// anything but erasable TypeScript syntax.

/** A kind's stable identity. History and `next` rules refer to it; the title is free to change. */
export const KIND_ID = /^[a-z][a-z0-9-]{1,31}$/;

/**
 * The start of a saved voting type's id (`custom-` + 20 hex characters, `CUSTOM_KIND_ID` in
 * team-api.ts). No plugin folder and no manifest id may start with it, so a saved type can never
 * collide with a core, plugin or other person's kind.
 */
export const CUSTOM_KIND_PREFIX = "custom-";

export const KIND_LIMITS = {
  title: 40,
  prompt: 120,
  options: 24,
  /** A vote value, and so also an option typed into a `list` setting. */
  value: 40,
  label: 40,
  icon: 8,
  settings: 6,
  /** A `text` or `url` setting's value. */
  text: 200,
  rules: 4,
  /** How deep `next` may nest once the kinds it names are inlined. */
  depth: 3,
  /** A manifest (`kind.json`), in bytes. */
  bytes: 4096,
  /** Plugin kinds in the plugins folder. */
  kinds: 24,
  /** A `timer`'s length, in whole seconds. */
  timerMin: 10,
  timerMax: 600,
} as const;

/** One field of the form the room fills in for a round. */
export type SettingField =
  | {
      readonly key: string;
      readonly label: string;
      readonly type: "text" | "url";
      /** Without it the round can't be voted on until the field is filled in. */
      readonly optional?: boolean;
      readonly placeholder?: string;
    }
  | {
      readonly key: string;
      readonly label: string;
      /** A list of short texts; the round needs at least `min` of them. */
      readonly type: "list";
      readonly min: number;
      readonly max: number;
    }
  | { readonly key: string; readonly label: string; readonly type: "checkbox" };

export type SettingValue = string | boolean | readonly string[];
export type Settings = Readonly<Record<string, SettingValue>>;

export interface KindOption {
  /** The stored vote. Unique within the kind; never reuse one for a different meaning. */
  readonly value: string;
  readonly label: string;
  /** An emoji, shown before the label. */
  readonly icon?: string;
  /** Counts toward the mean. Left out, the option is excluded from it ("?", "not sure"). */
  readonly weight?: number;
}

/** After a round the server closed: the first rule that matches decides what is played next. */
export interface NextRule<Ref> {
  /** Every vote, or at least one, is this value. Left out, the rule always matches. */
  readonly when?: { readonly all: string } | { readonly any: string };
  readonly kind: Ref;
}

/** When the server closes a round on its own (see `KindDef.closeWhen`). */
export type CloseWhen = "all-answered" | { readonly all: string };

/**
 * A kind. `Ref` is how `next` names a kind: its id in a manifest, the whole definition once
 * resolved (what a room stores, so every client and the server play the same rules whatever
 * version they run).
 */
export interface KindDef<Ref = string> {
  readonly schema: 1;
  readonly id: string;
  readonly title: string;
  /** Shown above the ballot; may be empty. `{key}` stands for the `text` setting `key`. */
  readonly prompt: string;
  readonly settings?: readonly SettingField[];
  /** Fixed, or whatever the room typed into a `list` setting. */
  readonly options: readonly KindOption[] | { readonly fromSetting: string };
  /** `cards` suit labels of a few characters; `radios` anything longer. */
  readonly ballot: "cards" | "radios";
  /** Cards only: choosing the chosen card again takes the vote back. */
  readonly reclickClears?: boolean;
  /** Counted, when the round is revealed, for everyone present who hasn't chosen. */
  readonly defaultValue?: string;
  /** `hidden`: votes show when the round closes. `live`: as they are cast. */
  readonly visibility: "hidden" | "live";
  /** Never say who voted what, while this `checkbox` setting is ticked. */
  readonly anonymous?: { readonly whenSetting: string };
  readonly results: {
    /** `per-option` adds a count (and the voters) per option to the per-person list. */
    readonly layout: "per-person" | "per-option";
    readonly stat: "mean" | "mode" | "none";
    /** Confetti when at least two counted votes all agree. */
    readonly celebrate?: "unanimous";
  };
  /**
   * The server closes the round once everyone present has chosen (`all-answered`), or has
   * chosen this one option (`{ all }`). Left out: someone reveals.
   */
  readonly closeWhen?: CloseWhen;
  /**
   * Only with `closeWhen`. The ballot stays locked until someone starts the countdown; when it
   * runs out the server closes the round, counting `defaultValue` for whoever hasn't chosen.
   */
  readonly timer?: { readonly seconds: number };
  /** `false`: the round never reaches the history. */
  readonly record?: false;
  /** Only with `closeWhen`. No rule matches: the round is revealed as usual. */
  readonly next?: readonly NextRule<Ref>[];
}

export type ResolvedKind = KindDef<ResolvedKind>;

export interface Summary {
  /** The result on its own ("5.3", "🟢 Fits"); empty when there is none. */
  readonly outcome: string;
  /** One line for the action bar and the history ("Avg: 5.3", "🟢 Fits (3 of 5)"). */
  readonly line: string;
  readonly celebrate: boolean;
}

// --- Reading untrusted data ---------------------------------------------------------------

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isText = (v: unknown, max: number, min = 1): v is string =>
  typeof v === "string" && v.length >= min && v.length <= max && v === v.trim();

const isNumber = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const SETTING_KEY = /^[a-z][a-zA-Z0-9]{0,23}$/;
const PLACEHOLDER = /\{([^{}]*)\}/g;
/** Every key a kind may have, by where it goes. A manifest with any other is refused. */
export const KIND_KEYS = {
  kind: [
    "schema",
    "id",
    "title",
    "prompt",
    "settings",
    "options",
    "ballot",
    "reclickClears",
    "defaultValue",
    "visibility",
    "anonymous",
    "results",
    "closeWhen",
    "timer",
    "record",
    "next",
  ],
  setting: ["key", "label", "type", "optional", "placeholder", "min", "max"],
  option: ["value", "label", "icon", "weight"],
  typedOptions: ["fromSetting"],
  anonymous: ["whenSetting"],
  results: ["layout", "stat", "celebrate"],
  rule: ["when", "kind"],
  when: ["all", "any"],
  closeWhen: ["all"],
  timer: ["seconds"],
};

type RefReader<Ref> = (raw: unknown, at: string, problems: string[]) => Ref | null;

/**
 * Reads a kind, adding what is wrong with it to `problems`; the result is only to be used when
 * nothing was added. `strict` (manifests) also refuses keys the schema doesn't know.
 */
function read<Ref>(
  raw: unknown,
  readRef: RefReader<Ref>,
  strict: boolean,
  problems: string[],
  at = "",
): KindDef<Ref> | null {
  const say = (message: string): void => {
    problems.push(at + message);
  };
  if (!isRecord(raw)) {
    say("the kind must be an object");
    return null;
  }
  /** `value` as an object with nothing but `keys` (others are reported when strict). */
  const fields = (value: unknown, where: string, keys: string[]): Record<string, unknown> => {
    if (!isRecord(value)) {
      say(`${where} must be an object`);
      return {};
    }
    for (const key of strict ? Object.keys(value) : []) {
      if (!keys.includes(key)) say(`${where} has an unknown key "${key}"`);
    }
    return value;
  };
  const items = (value: unknown, where: string, min: number, max: number): unknown[] => {
    if (Array.isArray(value) && value.length >= min && value.length <= max) return value;
    say(`${where} must be a list of ${min} to ${max}`);
    return [];
  };

  fields(raw, "the kind", KIND_KEYS.kind);
  if (raw["schema"] !== 1) say('"schema" must be 1');
  const { id, title, prompt } = raw;
  if (typeof id !== "string" || !KIND_ID.test(id)) {
    say('"id" must be 2 to 32 lowercase letters, digits or dashes, starting with a letter');
  }
  if (!isText(title, KIND_LIMITS.title))
    say(`"title" must be 1 to ${KIND_LIMITS.title} characters`);
  if (!isText(prompt, KIND_LIMITS.prompt, 0)) {
    say(`"prompt" must be a text of up to ${KIND_LIMITS.prompt} characters (it may be empty)`);
  }

  const settings: SettingField[] = [];
  const rawSettings =
    raw["settings"] === undefined
      ? []
      : items(raw["settings"], '"settings"', 1, KIND_LIMITS.settings);
  for (const [i, item] of rawSettings.entries()) {
    const where = `settings[${i}]`;
    const { key, label, type, optional, placeholder, min, max } = fields(
      item,
      where,
      KIND_KEYS.setting,
    );
    if (typeof key !== "string" || !SETTING_KEY.test(key)) {
      say(`${where}.key must be a short camelCase name`);
    } else if (settings.some((s) => s.key === key)) {
      say(`setting "${key}" appears twice`);
    } else if (!isText(label, KIND_LIMITS.label)) {
      say(`${where}.label must be 1 to ${KIND_LIMITS.label} characters`);
    } else if (type === "checkbox") {
      settings.push({ key, label, type });
    } else if (type === "list") {
      const whole =
        isNumber(min) && isNumber(max) && Number.isInteger(min) && Number.isInteger(max);
      if (whole && min >= 1 && max >= min && max <= KIND_LIMITS.options) {
        settings.push({ key, label, type, min, max });
      } else {
        say(`${where} needs whole numbers 1 ≤ min ≤ max ≤ ${KIND_LIMITS.options}`);
      }
    } else if (type === "text" || type === "url") {
      if (optional !== undefined && typeof optional !== "boolean") {
        say(`${where}.optional must be true or false`);
      }
      if (placeholder !== undefined && !isText(placeholder, KIND_LIMITS.label)) {
        say(`${where}.placeholder must be 1 to ${KIND_LIMITS.label} characters`);
      }
      settings.push({
        key,
        label,
        type,
        ...(optional === true ? { optional } : {}),
        ...(isText(placeholder, KIND_LIMITS.label) ? { placeholder } : {}),
      });
    } else {
      say(`${where}.type must be "text", "url", "list" or "checkbox"`);
    }
  }
  const hasSetting = (key: unknown, type: SettingField["type"]): key is string =>
    settings.some((s) => s.key === key && s.type === type);
  for (const [, key] of typeof prompt === "string" ? prompt.matchAll(PLACEHOLDER) : []) {
    if (!hasSetting(key, "text")) say(`"prompt": {${key}} must name a "text" setting`);
  }

  const fixed: KindOption[] = [];
  let options: KindDef["options"] = fixed;
  if (Array.isArray(raw["options"])) {
    const rawOptions = items(raw["options"], '"options"', 2, KIND_LIMITS.options);
    for (const [i, item] of rawOptions.entries()) {
      const where = `options[${i}]`;
      const { value, label, icon, weight } = fields(item, where, KIND_KEYS.option);
      if (!isText(value, KIND_LIMITS.value)) {
        say(`${where}.value must be 1 to ${KIND_LIMITS.value} characters, no outer spaces`);
      } else if (fixed.some((o) => o.value === value)) {
        say(`option value "${value}" appears twice`);
      } else if (!isText(label, KIND_LIMITS.label)) {
        say(`${where}.label must be 1 to ${KIND_LIMITS.label} characters, no outer spaces`);
      } else {
        if (icon !== undefined && !isText(icon, KIND_LIMITS.icon)) {
          say(`${where}.icon must be one emoji`);
        }
        if (weight !== undefined && !isNumber(weight)) say(`${where}.weight must be a number`);
        fixed.push({
          value,
          label,
          ...(isText(icon, KIND_LIMITS.icon) ? { icon } : {}),
          ...(isNumber(weight) ? { weight } : {}),
        });
      }
    }
  } else {
    const { fromSetting } = fields(raw["options"], '"options"', KIND_KEYS.typedOptions);
    if (hasSetting(fromSetting, "list")) options = { fromSetting };
    else say('"options" must be a list of options, or { "fromSetting": <a "list" setting> }');
  }
  const isValue = (v: unknown): v is string => fixed.some((o) => o.value === v);

  const { ballot, reclickClears, defaultValue, visibility, closeWhen, record } = raw;
  if (ballot !== "cards" && ballot !== "radios") say('"ballot" must be "cards" or "radios"');
  if (reclickClears !== undefined && typeof reclickClears !== "boolean") {
    say('"reclickClears" must be true or false');
  }
  if (defaultValue !== undefined && !isValue(defaultValue)) {
    say('"defaultValue" must be the value of one of the fixed options');
  }
  if (visibility !== "hidden" && visibility !== "live") {
    say('"visibility" must be "hidden" or "live"');
  }

  let anonymous: KindDef["anonymous"];
  if (raw["anonymous"] !== undefined) {
    const { whenSetting } = fields(raw["anonymous"], '"anonymous"', KIND_KEYS.anonymous);
    if (!hasSetting(whenSetting, "checkbox")) {
      say('"anonymous" must be { "whenSetting": <a "checkbox" setting> }');
    } else if (visibility === "live") {
      say('"anonymous" needs "visibility": "hidden"');
    } else {
      anonymous = { whenSetting };
    }
  }

  const results = fields(raw["results"], '"results"', KIND_KEYS.results);
  const { layout, stat, celebrate } = results;
  if (layout !== "per-person" && layout !== "per-option") {
    say('"results.layout" must be "per-person" or "per-option"');
  }
  if (stat !== "mean" && stat !== "mode" && stat !== "none") {
    say('"results.stat" must be "mean", "mode" or "none"');
  }
  if (stat === "mean" && !fixed.some((o) => o.weight !== undefined)) {
    say('"results.stat": "mean" needs options with a "weight"');
  }
  if (celebrate !== undefined && celebrate !== "unanimous") {
    say('"results.celebrate" can only be "unanimous"');
  }

  let close: CloseWhen | undefined;
  if (closeWhen === "all-answered") {
    close = closeWhen;
  } else if (closeWhen !== undefined) {
    const { all } = isRecord(closeWhen)
      ? fields(closeWhen, '"closeWhen"', KIND_KEYS.closeWhen)
      : {};
    if (isValue(all)) close = { all };
    else say('"closeWhen" must be "all-answered" or { "all": <option value> }');
  }

  let timer: KindDef["timer"];
  if (raw["timer"] !== undefined) {
    const { seconds } = fields(raw["timer"], '"timer"', KIND_KEYS.timer);
    const { timerMin, timerMax } = KIND_LIMITS;
    if (
      !isNumber(seconds) ||
      !Number.isInteger(seconds) ||
      seconds < timerMin ||
      seconds > timerMax
    ) {
      say(`"timer.seconds" must be a whole number from ${timerMin} to ${timerMax}`);
    } else if (closeWhen === undefined) {
      say('"timer" needs "closeWhen"');
    } else {
      timer = { seconds };
    }
  }
  if (record !== undefined && typeof record !== "boolean") say('"record" must be true or false');

  let next: NextRule<Ref>[] | undefined;
  if (raw["next"] !== undefined) {
    if (closeWhen === undefined) say('"next" needs "closeWhen"');
    next = [];
    for (const [i, item] of items(raw["next"], '"next"', 1, KIND_LIMITS.rules).entries()) {
      const where = `next[${i}]`;
      const rule = fields(item, where, KIND_KEYS.rule);
      let when: NextRule<Ref>["when"];
      if (rule["when"] !== undefined) {
        const { all, any } = fields(rule["when"], `${where}.when`, KIND_KEYS.when);
        if (isValue(all) && any === undefined) when = { all };
        else if (isValue(any) && all === undefined) when = { any };
        else say(`${where}.when must be { "all": <option value> } or { "any": <option value> }`);
      }
      const kind = readRef(rule["kind"], `${at}${where}.kind`, problems);
      if (kind !== null) next.push({ ...(when ? { when } : {}), kind });
    }
  }

  return {
    schema: 1,
    id: id as string,
    title: title as string,
    prompt: prompt as string,
    ...(settings.length > 0 ? { settings } : {}),
    options,
    ballot: ballot as KindDef["ballot"],
    ...(reclickClears === true ? { reclickClears } : {}),
    ...(isValue(defaultValue) ? { defaultValue } : {}),
    visibility: visibility as KindDef["visibility"],
    ...(anonymous ? { anonymous } : {}),
    results: {
      layout: layout as KindDef["results"]["layout"],
      stat: stat as KindDef["results"]["stat"],
      ...(celebrate === "unanimous" ? { celebrate } : {}),
    },
    ...(close ? { closeWhen: close } : {}),
    ...(timer ? { timer } : {}),
    ...(record === false ? { record } : {}),
    ...(next ? { next } : {}),
  };
}

/**
 * Checks a manifest (a `kind.json`): the kind, or everything that is wrong with it. Strict, so
 * a mistyped key is reported instead of being ignored.
 */
export function checkManifest(
  raw: unknown,
): { readonly kind: KindDef; readonly problems: null } | { readonly problems: string[] } {
  const problems: string[] = [];
  const readId: RefReader<string> = (ref, at, found) => {
    if (typeof ref === "string" && KIND_ID.test(ref)) return ref;
    found.push(`${at} must be the id of a kind`);
    return null;
  };
  const kind = read(raw, readId, true, problems);
  return kind && problems.length === 0 ? { kind, problems: null } : { problems };
}

/**
 * A resolved kind as a room stores it, or null for anything that isn't one. Never throws:
 * whatever a client wrote there, the room keeps working.
 */
export function parseKind(raw: unknown): ResolvedKind | null {
  const problems: string[] = [];
  const nested =
    (depth: number): RefReader<ResolvedKind> =>
    (inner, at, found) => {
      if (depth < KIND_LIMITS.depth) return read(inner, nested(depth + 1), false, found, `${at}: `);
      found.push(`${at} is nested too deep`);
      return null;
    };
  const kind = read(raw, nested(1), false, problems);
  return kind && problems.length === 0 ? kind : null;
}

/**
 * Inlines the kinds a manifest's `next` rules name. Null when one is missing or the chain is
 * longer than a room may store (which a loop always is).
 */
export function resolveKind(
  kind: KindDef,
  find: (id: string) => KindDef | undefined,
  depth = 1,
): ResolvedKind | null {
  const { next: rules, ...rest } = kind;
  if (!rules) return rest;
  const next: NextRule<ResolvedKind>[] = [];
  for (const rule of rules) {
    const target = depth < KIND_LIMITS.depth ? find(rule.kind) : undefined;
    const resolved = target ? resolveKind(target, find, depth + 1) : null;
    if (!resolved) return null;
    next.push({ ...rule, kind: resolved });
  }
  return { ...rest, next };
}

/**
 * What is wrong with one kind of a set, by its index in the list given to `checkKindSet`.
 * Findings, not sentences: the plugins check, the Worker and the editor each word them.
 * - `reserved`: its id is one of the reserved ids (the built-in kinds').
 * - `prefix`: its id starts with CUSTOM_KIND_PREFIX.
 * - `taken`: an earlier kind of the list has its id.
 * - `missing`: `next[rule]` names `id`, which no kind of the set has.
 * - `chain`: its `next` rules chain more than KIND_LIMITS.depth kinds, or loop.
 */
export type KindSetFinding =
  | { readonly index: number; readonly problem: "reserved" | "prefix" | "taken" }
  | {
      readonly index: number;
      readonly problem: "missing";
      readonly rule: number;
      readonly id: string;
    }
  | { readonly index: number; readonly problem: "chain" };

/**
 * The rules for a set of kinds whose `next` rules name each other (the plugins folder, or one
 * person's saved voting types): ids are unique, not reserved and don't start with
 * CUSTOM_KIND_PREFIX; every `next` names a kind of the set; every chain resolves. A kind refused
 * for its id is left out of the set: nothing can lead to it, and it isn't checked further.
 * Findings about ids come first, then the others, each in the order of `kinds`.
 */
export function checkKindSet(
  kinds: readonly KindDef[],
  reserved: readonly string[],
): KindSetFinding[] {
  const findings: KindSetFinding[] = [];
  const set = new Map<string, KindDef>();
  kinds.forEach((kind, index) => {
    if (reserved.includes(kind.id)) findings.push({ index, problem: "reserved" });
    else if (kind.id.startsWith(CUSTOM_KIND_PREFIX)) findings.push({ index, problem: "prefix" });
    else if (set.has(kind.id)) findings.push({ index, problem: "taken" });
    else set.set(kind.id, kind);
  });
  const find = (id: string): KindDef | undefined => set.get(id);
  kinds.forEach((kind, index) => {
    if (set.get(kind.id) !== kind) return;
    let missing = false;
    (kind.next ?? []).forEach((rule, i) => {
      if (find(rule.kind)) return;
      missing = true;
      findings.push({ index, problem: "missing", rule: i, id: rule.kind });
    });
    if (!missing && !resolveKind(kind, find)) findings.push({ index, problem: "chain" });
  });
  return findings;
}

// --- A round of a kind --------------------------------------------------------------------

/** Coerces whatever is stored as a round's settings into values for the kind's fields. */
export function parseSettings(kind: ResolvedKind, raw: unknown): Settings {
  const stored = isRecord(raw) ? raw : {};
  const settings: Record<string, SettingValue> = {};
  for (const field of kind.settings ?? []) {
    const value: unknown = stored[field.key];
    if (field.type === "checkbox") {
      if (value === true) settings[field.key] = true;
    } else if (field.type === "list") {
      if (Array.isArray(value)) {
        settings[field.key] = value
          .slice(0, field.max)
          .map((item: unknown) =>
            typeof item === "string" ? item.slice(0, KIND_LIMITS.value) : "",
          );
      }
    } else if (typeof value === "string" && value !== "") {
      settings[field.key] = value.slice(0, KIND_LIMITS.text);
    }
  }
  return settings;
}

/** A `list` setting as typed, minus blanks and repeats. */
function listItems(settings: Settings, key: string): string[] {
  const typed = settings[key];
  const items = (Array.isArray(typed) ? typed : []).map((item) => item.trim()).filter(Boolean);
  return [...new Set(items)];
}

/** What can be voted for in this round. */
export function optionsOf(kind: ResolvedKind, settings: Settings): readonly KindOption[] {
  if (!("fromSetting" in kind.options)) return kind.options;
  return listItems(settings, kind.options.fromSetting).map((value) => ({ value, label: value }));
}

/** Labels of the settings still to fill in before the round can be voted on. */
export function missingSettings(kind: ResolvedKind, settings: Settings): string[] {
  return (kind.settings ?? [])
    .filter((field) => {
      if (field.type === "checkbox") return false;
      if (field.type === "list") return listItems(settings, field.key).length < field.min;
      const value = settings[field.key];
      return !field.optional && !(typeof value === "string" && value.trim());
    })
    .map((field) => field.label);
}

/** The kind's prompt for this round, with its `{key}` placeholders filled in. */
export function promptOf(kind: ResolvedKind, settings: Settings): string {
  return kind.prompt
    .replace(PLACEHOLDER, (_, key: string) => {
      const value = settings[key];
      return typeof value === "string" ? value : "";
    })
    .trim();
}

/** A stored vote as one of the round's options, or null. */
export function parseVote(kind: ResolvedKind, settings: Settings, raw: unknown): string | null {
  return optionsOf(kind, settings).some((o) => o.value === raw) ? (raw as string) : null;
}

export function isAnonymous(kind: ResolvedKind, settings: Settings): boolean {
  return kind.anonymous !== undefined && settings[kind.anonymous.whenSetting] === true;
}

/** An option as text: its emoji, if any, then its label. */
export const optionText = (option: KindOption): string =>
  option.icon ? `${option.icon} ${option.label}` : option.label;

/** Vote value → text, for the round's options. */
export function optionLabels(kind: ResolvedKind, settings: Settings): Record<string, string> {
  return Object.fromEntries(optionsOf(kind, settings).map((o) => [o.value, optionText(o)]));
}

/** Sums up a round's votes. Anything that isn't one of the round's options is left out. */
export function summarize(
  kind: ResolvedKind,
  settings: Settings,
  votes: readonly unknown[],
): Summary {
  const options = optionsOf(kind, settings);
  const cast = votes.flatMap((vote) => options.find((o) => o.value === vote) ?? []);
  const weighed = options.some((o) => o.weight !== undefined);
  // Options without a weight sit a weighted vote out ("?"): they don't break agreement either
  const counted = weighed ? cast.filter((o) => o.weight !== undefined) : cast;
  const celebrate =
    kind.results.celebrate === "unanimous" &&
    counted.length >= 2 &&
    counted.every((o) => o === counted[0]);

  if (kind.results.stat === "mean") {
    const weights = cast.flatMap((o) => o.weight ?? []);
    if (weights.length === 0) return { outcome: "", line: "No numeric votes", celebrate };
    const mean = weights.reduce((a, b) => a + b, 0) / weights.length;
    const outcome = mean % 1 === 0 ? mean.toString() : mean.toFixed(1);
    return { outcome, line: `Avg: ${outcome}`, celebrate };
  }
  if (kind.results.stat === "mode") {
    if (cast.length === 0) return { outcome: "", line: "No votes", celebrate };
    const count = (option: KindOption): number => cast.filter((o) => o === option).length;
    const top = Math.max(...options.map(count));
    const winners = options.filter((o) => count(o) === top).map(optionText);
    const outcome = winners.join(", ");
    return winners.length === 1
      ? { outcome, line: `${outcome} (${top} of ${cast.length})`, celebrate }
      : { outcome, line: `Tie: ${outcome} (${top} each)`, celebrate };
  }
  return { outcome: "", line: `${cast.length} ${cast.length === 1 ? "vote" : "votes"}`, celebrate };
}

/**
 * Whether the server closes a round of `kind` early: `votes` are those of everyone present (who
 * hasn't chosen: undefined), and at least one is present.
 */
export function closesNow(kind: ResolvedKind, votes: readonly (string | undefined)[]): boolean {
  const when = kind.closeWhen;
  if (when === undefined || votes.length === 0) return false;
  if (when === "all-answered") return votes.every((v) => v !== undefined);
  return votes.every((v) => v === when.all);
}

/** The kind to play after a round of `kind` closed with these votes, per its `next` rules. */
export function nextKind(kind: ResolvedKind, votes: readonly string[]): ResolvedKind | null {
  for (const rule of kind.next ?? []) {
    const when = rule.when;
    if (!when) return rule.kind;
    if ("all" in when) {
      if (votes.length > 0 && votes.every((v) => v === when.all)) return rule.kind;
    } else if (votes.includes(when.any)) {
      return rule.kind;
    }
  }
  return null;
}
