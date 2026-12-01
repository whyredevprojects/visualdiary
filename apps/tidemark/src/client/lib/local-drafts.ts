/**
 * Device-side safety net for unsaved writing. Every change is written here
 * first; a successful server save clears it. If the network is down the text
 * survives a reload and is synced when the connection comes back.
 *
 * Drafts belong to the account that wrote them: the key carries the user id
 * (`tm-draft:u:<userId>:entry:<date>:<type>`) and so does the value. A
 * jotting saved offline is kept whole under `tm-draft:u:<userId>:jotting:<id>`
 * (its client id) until sync.ts has created it on the server. Another
 * account signed in on the same browser never sees, pre-fills or syncs them.
 * Keys from before this scoping (`tm-draft:entry:…`, `tm-draft:review:…`)
 * can't be attributed to anyone, so they are dropped at start-up
 * (dropLegacy) rather than handed to whoever is signed in.
 *
 * The store takes a Storage-like object so it can be unit-tested without a
 * browser (local-drafts.test.ts).
 */

import type { EntryType, PeriodType } from "../../shared/domain";
import type { SaveEntryInput, SaveReviewInput } from "../../shared/schemas";

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  readonly length: number;
  key(index: number): string | null;
}

export type LocalDraft =
  | {
      kind: "entry";
      userId: string;
      date: string;
      type: EntryType;
      input: SaveEntryInput;
      savedAt: number;
    }
  | {
      kind: "review";
      userId: string;
      periodType: PeriodType;
      periodKey: string;
      input: SaveReviewInput;
      savedAt: number;
    }
  | {
      kind: "jotting";
      userId: string;
      /** The client-generated id the server will keep. */
      id: string;
      /** Journal date and wall clock, from the settings zone (as the server would). */
      date: string;
      localTime: string;
      occurredAt: number;
      input: { text: string; private: boolean };
      savedAt: number;
    }
  | {
      /**
       * A jotting deleted on this device while offline (or whose delete
       * failed): sync.ts sends the DELETE. Its create may already have
       * reached the server, so removing the local copy alone isn't enough.
       */
      kind: "jottingDelete";
      userId: string;
      id: string;
      date: string;
      savedAt: number;
    };

const PREFIX = "tm-draft:";
/** Every draft key of one user starts with this. */
export const userDraftPrefix = (userId: string) => `${PREFIX}u:${encodeURIComponent(userId)}:`;
const isLegacyKey = (key: string) =>
  key.startsWith(`${PREFIX}entry:`) || key.startsWith(`${PREFIX}review:`);

export const entryDraftKey = (userId: string, date: string, type: EntryType) =>
  `${userDraftPrefix(userId)}entry:${date}:${type}`;
export const reviewDraftKey = (userId: string, periodType: PeriodType, periodKey: string) =>
  `${userDraftPrefix(userId)}review:${periodType}:${periodKey}`;

export const jottingDraftKey = (userId: string, id: string) =>
  `${userDraftPrefix(userId)}jotting:${id}`;
export const jottingDeleteDraftKey = (userId: string, id: string) =>
  `${userDraftPrefix(userId)}jotting-delete:${id}`;

export function draftKey(draft: LocalDraft): string {
  switch (draft.kind) {
    case "entry":
      return entryDraftKey(draft.userId, draft.date, draft.type);
    case "review":
      return reviewDraftKey(draft.userId, draft.periodType, draft.periodKey);
    case "jotting":
      return jottingDraftKey(draft.userId, draft.id);
    case "jottingDelete":
      return jottingDeleteDraftKey(draft.userId, draft.id);
  }
}

/** Shape checks per kind (the value came from storage, so trust nothing). */
function wellFormed(value: LocalDraft): boolean {
  switch (value.kind) {
    case "entry":
    case "review":
      return Boolean(value.input);
    case "jotting":
      return (
        typeof value.id === "string" &&
        typeof value.date === "string" &&
        typeof value.localTime === "string" &&
        typeof value.occurredAt === "number" &&
        Boolean(value.input) &&
        typeof value.input.text === "string" &&
        typeof value.input.private === "boolean"
      );
    case "jottingDelete":
      return typeof value.id === "string" && typeof value.date === "string";
    default:
      return false;
  }
}

/** The draft stored under `key`, only if it is well-formed and its owner matches the key. */
function parse(key: string, raw: string | null): LocalDraft | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as LocalDraft;
    if (
      value &&
      typeof value === "object" &&
      wellFormed(value) &&
      typeof value.userId === "string" &&
      typeof value.savedAt === "number" &&
      draftKey(value) === key
    ) {
      return value;
    }
  } catch {
    // Corrupt entry: ignore it.
  }
  return null;
}

export function createDraftStore(storage: KeyValueStore | null) {
  const safe = <T>(fn: () => T, fallback: T): T => {
    if (!storage) return fallback;
    try {
      return fn();
    } catch {
      return fallback;
    }
  };
  /** Matching keys, collected first so removing while iterating is safe. */
  function keysWith(prefix: string): string[] {
    const out: string[] = [];
    if (!storage) return out;
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key?.startsWith(prefix)) out.push(key);
    }
    return out;
  }
  const listeners = new Set<() => void>();
  let version = 0;
  const notify = () => {
    version++;
    for (const listener of listeners) listener();
  };
  return {
    /** Called after any change made through this store (feeds useSyncExternalStore). */
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Changes on every write, so snapshots can be memoised on it. */
    version(): number {
      return version;
    },
    put(draft: LocalDraft): void {
      safe(() => storage?.setItem(draftKey(draft), JSON.stringify(draft)), undefined);
      notify();
    },
    get(key: string): LocalDraft | null {
      return safe(() => parse(key, storage?.getItem(key) ?? null), null);
    },
    remove(key: string): void {
      safe(() => storage?.removeItem(key), undefined);
      notify();
    },
    /** Removes the draft only if it hasn't been overwritten since `savedAt`. */
    removeIfUnchanged(key: string, savedAt: number): void {
      const current = this.get(key);
      if (current && current.savedAt <= savedAt) this.remove(key);
    },
    /** One user's drafts; nobody else's. */
    all(userId: string): LocalDraft[] {
      return safe(() => {
        const out: LocalDraft[] = [];
        for (const key of keysWith(userDraftPrefix(userId))) {
          const draft = parse(key, storage?.getItem(key) ?? null);
          if (draft?.userId === userId) out.push(draft);
        }
        return out;
      }, []);
    },
    /** Removes every draft key of one user (explicit sign-out). */
    removeAll(userId: string): void {
      safe(() => {
        for (const key of keysWith(userDraftPrefix(userId))) storage?.removeItem(key);
      }, undefined);
      notify();
    },
    /** Removes un-scoped drafts from before drafts carried their owner. */
    dropLegacy(): void {
      safe(() => {
        for (const key of keysWith(PREFIX)) if (isLegacyKey(key)) storage?.removeItem(key);
      }, undefined);
    },
  };
}

export type DraftStore = ReturnType<typeof createDraftStore>;

/**
 * Whether a device draft should win over what the server has: only when it
 * was written after the server copy last changed.
 */
export function localWins(local: LocalDraft | null, serverUpdatedAt: number | null): boolean {
  if (!local) return false;
  return serverUpdatedAt === null || local.savedAt > serverUpdatedAt;
}

function browserStorage(): KeyValueStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The app's shared store (localStorage when available). */
export const drafts = createDraftStore(browserStorage());
