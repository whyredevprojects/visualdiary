/**
 * Device-side safety net for unsaved writing. Every change is written here
 * first; a successful server save clears it. If the network is down the text
 * survives a reload and is synced when the connection comes back.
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
  | { kind: "entry"; date: string; type: EntryType; input: SaveEntryInput; savedAt: number }
  | {
      kind: "review";
      periodType: PeriodType;
      periodKey: string;
      input: SaveReviewInput;
      savedAt: number;
    };

const PREFIX = "tm-draft:";

export const entryDraftKey = (date: string, type: EntryType) => `${PREFIX}entry:${date}:${type}`;
export const reviewDraftKey = (periodType: PeriodType, periodKey: string) =>
  `${PREFIX}review:${periodType}:${periodKey}`;

export function draftKey(draft: LocalDraft): string {
  return draft.kind === "entry"
    ? entryDraftKey(draft.date, draft.type)
    : reviewDraftKey(draft.periodType, draft.periodKey);
}

function parse(raw: string | null): LocalDraft | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as LocalDraft;
    if (value && (value.kind === "entry" || value.kind === "review") && value.input) return value;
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
  return {
    put(draft: LocalDraft): void {
      safe(() => storage?.setItem(draftKey(draft), JSON.stringify(draft)), undefined);
    },
    get(key: string): LocalDraft | null {
      return safe(() => parse(storage?.getItem(key) ?? null), null);
    },
    remove(key: string): void {
      safe(() => storage?.removeItem(key), undefined);
    },
    /** Removes the draft only if it hasn't been overwritten since `savedAt`. */
    removeIfUnchanged(key: string, savedAt: number): void {
      const current = this.get(key);
      if (current && current.savedAt <= savedAt) this.remove(key);
    },
    all(): LocalDraft[] {
      return safe(() => {
        const out: LocalDraft[] = [];
        if (!storage) return out;
        for (let i = 0; i < storage.length; i++) {
          const key = storage.key(i);
          if (key?.startsWith(PREFIX)) {
            const draft = parse(storage.getItem(key));
            if (draft) out.push(draft);
          }
        }
        return out;
      }, []);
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
