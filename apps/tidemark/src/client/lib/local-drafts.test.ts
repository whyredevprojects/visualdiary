import { describe, expect, it } from "vitest";
import {
  createDraftStore,
  entryDraftKey,
  jottingDeleteDraftKey,
  jottingDraftKey,
  type KeyValueStore,
  type LocalDraft,
  localWins,
  reviewDraftKey,
} from "./local-drafts";

function memoryStorage(): KeyValueStore & { keys(): string[] } {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
    keys: () => [...map.keys()].sort(),
  };
}

const input = {
  form: null,
  wentWell: "Paired on the parser",
  didntGo: "",
  doDifferently: "",
  intentionOutcome: null,
  feel: null,
  status: "draft" as const,
  private: false,
};

const ALICE = "user_alice";
const BOB = "user_bob";

const entry = (userId: string, savedAt = 10, date = "2026-11-30"): LocalDraft => ({
  kind: "entry",
  userId,
  date,
  type: "evening",
  input,
  savedAt,
});

describe("draft store", () => {
  it("round-trips entry and review drafts", () => {
    const store = createDraftStore(memoryStorage());
    store.put(entry(ALICE));
    store.put({
      kind: "review",
      userId: ALICE,
      periodType: "week",
      periodKey: "2026-W49",
      input: { answers: ["a", "", "", ""], status: "draft", private: false },
      savedAt: 11,
    });
    expect(store.get(entryDraftKey(ALICE, "2026-11-30", "evening"))?.savedAt).toBe(10);
    expect(store.get(reviewDraftKey(ALICE, "week", "2026-W49"))?.kind).toBe("review");
    expect(store.all(ALICE)).toHaveLength(2);
  });

  it("only clears a draft that wasn't rewritten meanwhile", () => {
    const store = createDraftStore(memoryStorage());
    const key = entryDraftKey(ALICE, "2026-11-30", "evening");
    store.put(entry(ALICE, 20));
    store.removeIfUnchanged(key, 10);
    expect(store.get(key)).not.toBeNull();
    store.removeIfUnchanged(key, 20);
    expect(store.get(key)).toBeNull();
  });

  it("ignores corrupt values and works without storage", () => {
    const storage = memoryStorage();
    storage.setItem(`${entryDraftKey(ALICE, "2026-11-30", "evening")}`, "{not json");
    expect(createDraftStore(storage).all(ALICE)).toEqual([]);
    const none = createDraftStore(null);
    none.put(entry(ALICE));
    expect(none.all(ALICE)).toEqual([]);
  });
});

describe("drafts on a shared browser", () => {
  it("keys drafts by their owner, so another account never sees them", () => {
    const storage = memoryStorage();
    const store = createDraftStore(storage);
    store.put(entry(ALICE));
    expect(store.all(BOB)).toEqual([]);
    expect(store.get(entryDraftKey(BOB, "2026-11-30", "evening"))).toBeNull();
    expect(store.all(ALICE)).toEqual([entry(ALICE)]);
    expect(storage.keys()).toEqual(["tm-draft:u:user_alice:entry:2026-11-30:evening"]);
  });

  it("ignores a value whose owner doesn't match its key", () => {
    const storage = memoryStorage();
    // Alice's text planted under Bob's key (or a stale copy) is never Bob's.
    storage.setItem(entryDraftKey(BOB, "2026-11-30", "evening"), JSON.stringify(entry(ALICE)));
    const store = createDraftStore(storage);
    expect(store.get(entryDraftKey(BOB, "2026-11-30", "evening"))).toBeNull();
    expect(store.all(BOB)).toEqual([]);
    expect(store.all(ALICE)).toEqual([]);
  });

  it("escapes owner ids, so one id can't be a prefix trick for another", () => {
    const store = createDraftStore(memoryStorage());
    store.put(entry("a:entry"));
    expect(store.all("a")).toEqual([]);
    expect(store.all("a:entry")).toHaveLength(1);
  });

  it("removes only that user's drafts on sign-out", () => {
    const storage = memoryStorage();
    const store = createDraftStore(storage);
    store.put(entry(ALICE));
    store.put(entry(ALICE, 12, "2026-11-29"));
    store.put(entry(BOB));
    storage.setItem("tm-other", "kept");
    store.removeAll(ALICE);
    expect(store.all(ALICE)).toEqual([]);
    expect(store.all(BOB)).toHaveLength(1);
    expect(storage.getItem("tm-other")).toBe("kept");
  });

  it("drops un-scoped drafts from before drafts had owners", () => {
    const storage = memoryStorage();
    const legacy = { kind: "entry", date: "2026-11-30", type: "evening", input, savedAt: 1 };
    storage.setItem("tm-draft:entry:2026-11-30:evening", JSON.stringify(legacy));
    storage.setItem("tm-draft:review:week:2026-W49", JSON.stringify(legacy));
    const store = createDraftStore(storage);
    store.put(entry(ALICE));
    // Never attributed to whoever is signed in…
    expect(store.all(ALICE)).toEqual([entry(ALICE)]);
    // …and removed.
    store.dropLegacy();
    expect(storage.keys()).toEqual(["tm-draft:u:user_alice:entry:2026-11-30:evening"]);
  });
});

describe("jotting drafts", () => {
  const ID = "6f1b8d2e-6a43-4a43-9b1e-2f0c9d8e7a61";
  const jotting = (userId: string, savedAt = 10): LocalDraft => ({
    kind: "jotting",
    userId,
    id: ID,
    date: "2026-11-30",
    localTime: "14:05",
    occurredAt: Date.parse("2026-11-30T14:05:00Z"),
    input: { text: "Felt good after the demo", private: false },
    savedAt,
  });

  it("round-trips under a per-user, per-id key", () => {
    const storage = memoryStorage();
    const store = createDraftStore(storage);
    store.put(jotting(ALICE));
    store.put(entry(ALICE));
    expect(storage.keys()).toContain(`tm-draft:u:user_alice:jotting:${ID}`);
    expect(store.get(jottingDraftKey(ALICE, ID))).toEqual(jotting(ALICE));
    expect(
      store
        .all(ALICE)
        .map((d) => d.kind)
        .sort(),
    ).toEqual(["entry", "jotting"]);
  });

  it("ignores a jotting draft under another user's key, or without an id", () => {
    const storage = memoryStorage();
    storage.setItem(jottingDraftKey(BOB, ID), JSON.stringify(jotting(ALICE)));
    const { id: _id, ...noId } = jotting(BOB) as Extract<LocalDraft, { kind: "jotting" }>;
    storage.setItem(jottingDraftKey(BOB, "x"), JSON.stringify({ ...noId }));
    const store = createDraftStore(storage);
    expect(store.all(BOB)).toEqual([]);
    expect(store.all(ALICE)).toEqual([]);
  });

  it("keeps a pending delete under its own key", () => {
    const storage = memoryStorage();
    const store = createDraftStore(storage);
    const del: LocalDraft = {
      kind: "jottingDelete",
      userId: ALICE,
      id: ID,
      date: "2026-11-30",
      savedAt: 3,
    };
    store.put(del);
    expect(storage.keys()).toEqual([`tm-draft:u:user_alice:jotting-delete:${ID}`]);
    expect(store.get(jottingDeleteDraftKey(ALICE, ID))).toEqual(del);
    expect(store.all(ALICE)).toEqual([del]);
  });

  it("ignores malformed jotting drafts", () => {
    const storage = memoryStorage();
    const good = jotting(ALICE) as Extract<LocalDraft, { kind: "jotting" }>;
    const key = jottingDraftKey(ALICE, ID);
    for (const bad of [
      { ...good, input: { text: 42, private: false } },
      { ...good, input: null },
      { ...good, date: null },
      { ...good, savedAt: "later" },
    ]) {
      storage.setItem(key, JSON.stringify(bad));
      expect(createDraftStore(storage).get(key)).toBeNull();
    }
    storage.setItem(key, JSON.stringify(good));
    expect(createDraftStore(storage).get(key)).toEqual(good);
  });

  it("tells subscribers about every change", () => {
    const store = createDraftStore(memoryStorage());
    let calls = 0;
    const off = store.subscribe(() => calls++);
    const before = store.version();
    store.put(jotting(ALICE));
    store.removeIfUnchanged(jottingDraftKey(ALICE, ID), 10);
    store.put(jotting(ALICE));
    store.remove(jottingDraftKey(ALICE, ID));
    store.removeAll(ALICE);
    expect(calls).toBe(5);
    expect(store.version()).toBe(before + 5);
    off();
    store.put(jotting(ALICE));
    expect(calls).toBe(5);
  });
});

describe("localWins", () => {
  const draft = entry(ALICE, 100);
  it("prefers the newer copy", () => {
    expect(localWins(null, 50)).toBe(false);
    expect(localWins(draft, null)).toBe(true);
    expect(localWins(draft, 50)).toBe(true);
    expect(localWins(draft, 150)).toBe(false);
  });
});
