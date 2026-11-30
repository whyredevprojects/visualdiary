import { describe, expect, it } from "vitest";
import {
  createDraftStore,
  entryDraftKey,
  type KeyValueStore,
  localWins,
  reviewDraftKey,
} from "./local-drafts";

function memoryStorage(): KeyValueStore {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    get length() {
      return map.size;
    },
    key: (i) => [...map.keys()][i] ?? null,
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

describe("draft store", () => {
  it("round-trips entry and review drafts", () => {
    const store = createDraftStore(memoryStorage());
    store.put({ kind: "entry", date: "2026-11-30", type: "evening", input, savedAt: 10 });
    store.put({
      kind: "review",
      periodType: "week",
      periodKey: "2026-W49",
      input: { answers: ["a", "", "", ""], status: "draft", private: false },
      savedAt: 11,
    });
    expect(store.get(entryDraftKey("2026-11-30", "evening"))?.savedAt).toBe(10);
    expect(store.get(reviewDraftKey("week", "2026-W49"))?.kind).toBe("review");
    expect(store.all()).toHaveLength(2);
  });

  it("only clears a draft that wasn't rewritten meanwhile", () => {
    const store = createDraftStore(memoryStorage());
    const key = entryDraftKey("2026-11-30", "morning");
    store.put({ kind: "entry", date: "2026-11-30", type: "morning", input, savedAt: 20 });
    store.removeIfUnchanged(key, 10);
    expect(store.get(key)).not.toBeNull();
    store.removeIfUnchanged(key, 20);
    expect(store.get(key)).toBeNull();
  });

  it("ignores corrupt values and works without storage", () => {
    const storage = memoryStorage();
    storage.setItem("tm-draft:entry:x", "{not json");
    expect(createDraftStore(storage).all()).toEqual([]);
    const none = createDraftStore(null);
    none.put({ kind: "entry", date: "2026-11-30", type: "morning", input, savedAt: 1 });
    expect(none.all()).toEqual([]);
  });
});

describe("localWins", () => {
  const draft = {
    kind: "entry" as const,
    date: "d",
    type: "evening" as const,
    input,
    savedAt: 100,
  };
  it("prefers the newer copy", () => {
    expect(localWins(null, 50)).toBe(false);
    expect(localWins(draft, null)).toBe(true);
    expect(localWins(draft, 50)).toBe(true);
    expect(localWins(draft, 150)).toBe(false);
  });
});
