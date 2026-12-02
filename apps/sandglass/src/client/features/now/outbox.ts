/**
 * The punch outbox: every punch is written here (localStorage) before it
 * is sent, and leaves only once the server has answered. A punch made
 * offline, or a tab closed mid-request, is therefore replayed later with
 * the same client id, which the server applies exactly once.
 *
 * - Network failure: the punch stays queued; we retry when the browser
 *   comes back online, when Now opens, and every 30 seconds.
 * - The server refuses it (4xx): it is dropped and the user is told why.
 * - 5xx: it stays queued and is retried later.
 *
 * Module state (not React state), so a punch keeps syncing if the user
 * leaves the Now screen; the screen subscribes with useOutbox().
 */

import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import type { NowDto, PunchResultDto } from "../../../shared/api/now";
import {
  type OwnedPunch,
  partitionByOwner,
  punchBody,
  type QueuedPunch,
} from "../../../shared/now/optimistic";
import { ApiError, api } from "../../lib/api";
import { invalidateDayData, keys } from "../../lib/queries";

const STORAGE_KEY = "sg-punch-outbox";

interface StoredPunch extends OwnedPunch {
  queuedAt: number;
}

function load(): StoredPunch[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const value: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(value) ? (value as StoredPunch[]) : [];
  } catch {
    return [];
  }
}

let items: StoredPunch[] = typeof localStorage === "undefined" ? [] : load();
let inflight: string | null = null;
let offline = false;
const listeners = new Set<() => void>();
/** Results of punches sent from this tab, by client id (for Undo and the tag sheet). */
const results = new Map<string, PunchResultDto>();
const waiters = new Map<string, ((result: PunchResultDto | null) => void)[]>();

function emit() {
  for (const fn of listeners) fn();
}

function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Private mode or full storage: the queue still lives for this tab.
  }
  snapshotCache = null;
  emit();
}

function settle(clientId: string, result: PunchResultDto | null) {
  if (result) results.set(clientId, result);
  for (const resolve of waiters.get(clientId) ?? []) resolve(result);
  waiters.delete(clientId);
}

/* ── Store ────────────────────────────────────────────────────────────── */

export interface OutboxSnapshot {
  queue: readonly QueuedPunch[];
  offline: boolean;
}

let snapshotCache: { userId: string; snap: OutboxSnapshot } | null = null;

function snapshot(userId: string): OutboxSnapshot {
  if (snapshotCache?.userId === userId) return snapshotCache.snap;
  const snap = { queue: items.filter((p) => p.userId === userId), offline };
  snapshotCache = { userId, snap };
  return snap;
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  // Other tabs share the queue.
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      items = load();
      snapshotCache = null;
      fn();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(fn);
    window.removeEventListener("storage", onStorage);
  };
}

/** The signed-in user's queued punches, re-rendering when they change. */
export function useOutbox(userId: string): OutboxSnapshot {
  return useSyncExternalStore(
    subscribe,
    () => snapshot(userId),
    () => snapshot(userId),
  );
}

export function addPunch(userId: string, punch: QueuedPunch): void {
  items = [...items, { ...punch, userId, queuedAt: Date.now() }];
  save();
}

/** Removes a punch that hasn't been sent yet; false if it is being sent or is gone. */
export function withdrawPunch(clientId: string): boolean {
  if (inflight === clientId || !items.some((p) => p.clientId === clientId)) return false;
  items = items.filter((p) => p.clientId !== clientId);
  save();
  settle(clientId, null);
  return true;
}

/** Adds a tag or note to a punch still waiting to be sent; false if it is too late. */
export function amendPunch(
  clientId: string,
  changes: Pick<QueuedPunch, "tagId" | "note">,
): boolean {
  if (inflight === clientId || !items.some((p) => p.clientId === clientId)) return false;
  items = items.map((p) => (p.clientId === clientId ? { ...p, ...changes } : p));
  save();
  return true;
}

export function isQueued(clientId: string): boolean {
  return items.some((p) => p.clientId === clientId);
}

/** The server's answer for a punch: now if known, else once it is sent (null if dropped). */
export function resultOf(clientId: string): Promise<PunchResultDto | null> {
  const known = results.get(clientId);
  if (known) return Promise.resolve(known);
  if (!isQueued(clientId)) return Promise.resolve(null);
  return new Promise((resolve) => {
    waiters.set(clientId, [...(waiters.get(clientId) ?? []), resolve]);
  });
}

/* ── Sync ─────────────────────────────────────────────────────────────── */

export interface SyncHandlers {
  /** The server applied a punch (or had already applied it). */
  onApplied?: (result: PunchResultDto) => void;
  /** The server refused a punch; it was dropped. */
  onRefused?: (punch: QueuedPunch, error: ApiError) => void;
}

let handlers: SyncHandlers = {};

/** The Now screen listens while mounted; returns the unregister function. */
export function setSyncHandlers(next: SyncHandlers): () => void {
  handlers = next;
  return () => {
    if (handlers === next) handlers = {};
  };
}

let draining: Promise<void> | null = null;
let again = false;

function setOffline(value: boolean) {
  if (offline === value) return;
  offline = value;
  snapshotCache = null;
  emit();
}

async function drainOnce(qc: QueryClient, userId: string): Promise<void> {
  for (;;) {
    const next = items.find((p) => p.userId === userId);
    if (!next) return;
    inflight = next.clientId;
    emit();
    const { userId: _owner, queuedAt: _queuedAt, ...body } = next;
    try {
      // Names the owner: the server refuses it if another account is signed in now.
      const result = await api<PunchResultDto>("POST", "/punch", punchBody(next));
      setOffline(false);
      qc.setQueryData<NowDto>(keys.now, result.now);
      inflight = null;
      items = items.filter((p) => p.clientId !== next.clientId);
      save();
      settle(next.clientId, result);
      invalidateDayData(qc);
      handlers.onApplied?.(result);
    } catch (error) {
      inflight = null;
      if (error instanceof ApiError && error.status >= 400 && error.status < 500) {
        if (error.status === 401 || (error.status === 409 && error.code === "wrong_user")) {
          emit();
          return; // signed out or someone else signed in: keep it for its owner
        }
        items = items.filter((p) => p.clientId !== next.clientId);
        save();
        settle(next.clientId, null);
        void qc.invalidateQueries({ queryKey: keys.now });
        handlers.onRefused?.(body, error);
        continue;
      }
      // Network or server trouble: keep it and try again later.
      setOffline(error instanceof ApiError && error.isNetwork);
      emit();
      return;
    }
  }
}

/** Sends every queued punch, in order. Concurrent calls share one run. */
export function drain(qc: QueryClient, userId: string): Promise<void> {
  if (draining) {
    again = true;
    return draining;
  }
  draining = drainOnce(qc, userId).finally(() => {
    draining = null;
    if (again) {
      again = false;
      void drain(qc, userId);
    }
  });
  return draining;
}

/** Waits for any send in progress to finish. */
export function idle(): Promise<void> {
  return draining ?? Promise.resolve();
}

/**
 * Forgets every punch queued for `userId` (sign-out, delete my data), so
 * none is replayed later or left readable in this browser.
 */
export function clearOutbox(userId: string): void {
  const { own, others } = partitionByOwner(items, userId);
  if (own.length === 0) return;
  items = others;
  save();
  for (const p of own) settle(p.clientId, null);
}

/** For tests: forget everything. */
export function resetOutboxForTests(): void {
  items = [];
  inflight = null;
  offline = false;
  results.clear();
  waiters.clear();
  snapshotCache = null;
}
