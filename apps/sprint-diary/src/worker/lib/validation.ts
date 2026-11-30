import { badRequest } from "@workspace/accounts/server";
import type { Context } from "hono";
import type { z } from "zod";

/** Parses and validates a JSON body, throwing a 400 with field messages. */
export async function parseBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw badRequest("Expected a JSON body");
  }
  const result = schema.safeParse(raw);
  if (!result.success) {
    const fields: Record<string, string> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join(".") || "_";
      fields[key] ??= issue.message;
    }
    const first = result.error.issues[0]?.message ?? "Invalid request";
    throw badRequest(first, fields);
  }
  return result.data;
}
