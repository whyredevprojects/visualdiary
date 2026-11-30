/** Thin typed wrapper around fetch for the JSON API (see shared/api.ts). */

import type { ApiErrorBody } from "../../shared/api";
import type { CoachErrorKind } from "../../shared/coach";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
    readonly coachError: CoachErrorKind | null = null,
    /** Coach failures: the text matched the safety backstop; show the support card. */
    readonly safetyBackstop = false,
  ) {
    super(message);
    this.name = "ApiError";
  }

  /** True when the request never reached the server (offline, DNS, CORS…). */
  get isNetwork(): boolean {
    return this.status === 0;
  }
}

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export async function api<T>(method: Method, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin", headers: {} };
  if (body !== undefined) {
    init.headers = { "Content-Type": "application/json" };
    init.body = JSON.stringify(body);
  }

  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError(0, "network", "Can't reach Tidemark. Check your connection.");
  }

  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (data as Partial<ApiErrorBody> | null)?.error;
    throw new ApiError(
      res.status,
      err?.code ?? "unknown",
      err?.message ?? `Request failed (${res.status})`,
      err?.fields,
      err?.coachError ?? null,
      err?.safetyBackstop === true,
    );
  }
  return data as T;
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return "Something went wrong";
}
