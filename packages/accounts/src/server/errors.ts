import type { ContentfulStatusCode } from "hono/utils/http-status";

/** An error that maps directly onto an HTTP response. */
export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const badRequest = (message: string, fields?: Record<string, string>) =>
  new HttpError(400, "bad_request", message, fields);
export const unauthorized = (message = "Please sign in") =>
  new HttpError(401, "unauthorized", message);
export const forbidden = (message = "You are not allowed to do that") =>
  new HttpError(403, "forbidden", message);
/** Also used for "exists but not yours", so ids can't be probed. */
export const notFound = (what = "Resource") => new HttpError(404, "not_found", `${what} not found`);
export const conflict = (message: string) => new HttpError(409, "conflict", message);
export const tooManyRequests = () =>
  new HttpError(429, "rate_limited", "Too many attempts, please wait a minute");

/**
 * A log-safe description of an unexpected error.
 *
 * Drizzle wraps every database failure in a DrizzleQueryError whose message
 * is "Failed query: <sql> params: <params>", and the params are user content
 * (journal text, names). Logs get the error's name and its *cause* (the
 * driver's own message, e.g. "D1_ERROR: UNIQUE constraint failed: …"),
 * never the wrapper's message or the params.
 */
export function describeError(error: unknown): { name: string; message: string } {
  if (!(error instanceof Error)) return { name: typeof error, message: "non-Error thrown" };
  if (error.name === "DrizzleQueryError" || error.message.startsWith("Failed query:")) {
    const cause = error.cause instanceof Error ? error.cause.message : "unknown cause";
    return { name: error.name, message: cause };
  }
  return { name: error.name, message: error.message };
}
