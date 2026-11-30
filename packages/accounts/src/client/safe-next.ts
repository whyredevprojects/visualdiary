/**
 * Sanitises a post-sign-in redirect target: only same-origin paths survive.
 * Parsing (rather than prefix checks) catches tricks like "/\\evil.com",
 * which browsers resolve to "//evil.com".
 */
export function safeNext(
  next: string | null,
  origin: string = (globalThis as { location?: { origin: string } }).location?.origin ?? "",
): string {
  if (!next?.startsWith("/")) return "/";
  try {
    const url = new URL(next, origin);
    return url.origin === origin ? `${url.pathname}${url.search}${url.hash}` : "/";
  } catch {
    return "/";
  }
}
