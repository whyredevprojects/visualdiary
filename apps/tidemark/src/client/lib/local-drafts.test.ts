import { describe, expect, it } from "vitest";
import {
  createDraftStore,
  entryDraftKey,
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

describe("localWins", () => {
  const draft = entry(ALICE, 100);
  it("prefers the newer copy", () => {
    expect(localWins(null, 50)).toBe(false);
    expect(localWins(draft, null)).toBe(true);
    expect(localWins(draft, 50)).toBe(true);
    expect(localWins(draft, 150)).toBe(false);
  });
});
