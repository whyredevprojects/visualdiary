/** Coach failures as HTTP errors carrying a `coachError` kind (§7.5). */

import { HttpError } from "@workspace/accounts/server";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { CoachErrorKind } from "../../shared/coach";
import type { ProviderErrorKind } from "./provider";

const STATUS: Record<CoachErrorKind, ContentfulStatusCode> = {
  not_configured: 409,
  disabled: 409,
  excluded: 409,
  invalid_key: 422,
  no_access: 422,
  no_credit: 422,
  spend_cap: 422,
  refused: 422,
  rate_limited: 429,
  ceiling_reached: 429,
  bad_request: 502,
  malformed: 502,
  model_missing: 502,
  provider_down: 503,
  timeout: 504,
};

/** Indicative copy; the UI owns final wording and keys off `coachError`. */
const MESSAGES: Record<CoachErrorKind, string> = {
  not_configured: "Add an Anthropic key in Settings to use the coach.",
  disabled: "The coach is switched off in Settings.",
  excluded: "This entry is kept from the coach.",
  invalid_key: "Your Anthropic key isn't being accepted. It may have been revoked or mistyped.",
  no_access: "This key doesn't have access to the model your plan uses.",
  no_credit: "Your Anthropic account is out of credit. Coaching is paused until you top up.",
  spend_cap: "Your Anthropic spend limit has been reached for this period.",
  refused: "The coach couldn't respond to this entry.",
  rate_limited: "Anthropic is limiting requests on your key right now. Try again in a minute.",
  ceiling_reached: "The coach has reached this month's spending ceiling.",
  bad_request: "Something went wrong on our side.",
  malformed: "The coach isn't available right now.",
  model_missing: "The coach isn't available right now.",
  provider_down: "The coach isn't available right now.",
  timeout: "The coach took too long. Your entry is saved.",
};

export class CoachError extends HttpError {
  constructor(
    readonly kind: CoachErrorKind,
    /** The entry matched the deterministic safety backstop (§4.3): show the support card. */
    readonly safetyBackstop = false,
  ) {
    super(STATUS[kind], "coach_error", MESSAGES[kind]);
    this.name = "CoachError";
  }
}

/** Provider kinds that are internal (retry signals) map onto user-facing ones. */
export function coachKindOf(kind: ProviderErrorKind): CoachErrorKind {
  switch (kind) {
    case "truncated":
      return "malformed";
    default:
      return kind;
  }
}
