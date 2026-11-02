/**
 * Awaits a `mutateAsync(...)` call without letting a rejection escape.
 *
 * TanStack Query already records the failure in the mutation's `error`,
 * which the UI renders, so callers only need to know whether it succeeded.
 * Returns `{ ok: false }` on failure instead of throwing, which would
 * otherwise surface as an unhandled promise rejection from an event handler.
 */
export async function settle<T>(
  promise: Promise<T>,
): Promise<{ ok: true; value: T } | { ok: false }> {
  try {
    return { ok: true, value: await promise };
  } catch {
    return { ok: false };
  }
}
