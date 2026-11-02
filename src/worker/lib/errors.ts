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
