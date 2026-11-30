/**
 * The JSON payload of every Web Push message Tidemark sends. The service
 * worker shows `title`/`body` as a notification tagged `tag` (so a newer
 * nudge replaces an older one) and opens `url` on click.
 */
export interface PushPayload {
  title: string;
  body: string;
  /** App path to open, e.g. "/write/morning" or "/review/week/2026-W49". */
  url: string;
  tag: string;
}
