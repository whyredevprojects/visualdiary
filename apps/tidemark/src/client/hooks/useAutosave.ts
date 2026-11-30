import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "../lib/api";
import { draftKey, drafts, type LocalDraft } from "../lib/local-drafts";

export type SaveState = "idle" | "pending" | "saving" | "saved" | "offline" | "error";

interface Options<TInput, TResult> {
  /** Builds the device draft for an input (also gives the storage key). */
  toLocal: (input: TInput, savedAt: number) => LocalDraft;
  /** Sends the input to the server. */
  send: (input: TInput) => Promise<TResult>;
  /** Called after a successful server save. */
  onSaved?: (result: TResult) => void;
  delayMs?: number;
}

/**
 * Debounced autosave that never loses text: every change goes to device
 * storage first, then to the server after a pause. Network failures leave
 * the device copy in place ("offline") and retry when the browser is back
 * online; other failures report "error" with the text still in the fields.
 */
export function useAutosave<TInput, TResult>({
  toLocal,
  send,
  onSaved,
  delayMs = 1200,
}: Options<TInput, TResult>) {
  const [state, setState] = useState<SaveState>("idle");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<TInput | null>(null);
  const inFlight = useRef<Promise<TResult | null> | null>(null);
  const last = useRef<TInput | null>(null);
  const stateRef = useRef<SaveState>("idle");
  stateRef.current = state;
  const opts = useRef({ toLocal, send, onSaved });
  useEffect(() => {
    opts.current = { toLocal, send, onSaved };
  });

  const run = useCallback(async (input: TInput): Promise<TResult | null> => {
    last.current = input;
    const savedAt = Date.now();
    const local = opts.current.toLocal(input, savedAt);
    drafts.put(local);
    setState("saving");
    try {
      // Saves run one after another so an older body never lands last.
      if (inFlight.current) await inFlight.current.catch(() => null);
      const promise = opts.current.send(input);
      inFlight.current = promise;
      const result = await promise;
      drafts.removeIfUnchanged(draftKey(local), savedAt);
      if (pending.current === null) setState("saved");
      opts.current.onSaved?.(result);
      return result;
    } catch (error) {
      if (error instanceof ApiError && (error.isNetwork || !navigator.onLine)) setState("offline");
      else setState("error");
      throw error;
    } finally {
      inFlight.current = null;
    }
  }, []);

  /** Queue a save after the pause. The device copy is written right away. */
  const schedule = useCallback(
    (input: TInput) => {
      drafts.put(opts.current.toLocal(input, Date.now()));
      pending.current = input;
      setState("pending");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        const next = pending.current;
        pending.current = null;
        timer.current = null;
        if (next !== null) void run(next).catch(() => undefined);
      }, delayMs);
    },
    [delayMs, run],
  );

  /** Save now (Done, Retry). Rejects on failure; the device copy stays. */
  const saveNow = useCallback(
    (input: TInput) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      pending.current = null;
      return run(input);
    },
    [run],
  );

  // Back online: send the copy that was kept on the device.
  useEffect(() => {
    const onOnline = () => {
      if (stateRef.current === "offline" && last.current !== null) {
        void run(last.current).catch(() => undefined);
      }
    };
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [run]);

  // Leaving the screen: send whatever is still waiting.
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
      const next = pending.current;
      if (next !== null) void run(next).catch(() => undefined);
    },
    [run],
  );

  return { state, schedule, saveNow, setState };
}

/** Status copy under the field (write-screen spec). */
export function saveStateText(state: SaveState): string | null {
  if (state === "saved") return "Saved";
  if (state === "saving") return "Saving…";
  if (state === "offline") return "Saved on this device. It will sync when you're back online.";
  return null;
}
