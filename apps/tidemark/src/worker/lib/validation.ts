import { badRequest } from "@workspace/accounts/server";
import type { Context } from "hono";
import type { z } from "zod";

function fail(error: z.ZodError): never {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_";
    fields[key] ??= issue.message;
  }
  throw badRequest(error.issues[0]?.message ?? "Invalid request", fields);
}

/** Parses and validates a JSON body, throwing a 400 with field messages. */
export async function parseBody<S extends z.ZodType>(c: Context, schema: S): Promise<z.output<S>> {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    throw badRequest("Expected a JSON body");
  }
  const result = schema.safeParse(raw);
  if (!result.success) fail(result.error);
  return result.data;
}

/** Validates a single value (path or query parameter). */
export function parseValue<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) fail(result.error);
  return result.data;
}
