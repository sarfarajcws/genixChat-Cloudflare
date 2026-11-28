import type { z } from "zod";
import { Errors } from "../errors";

/** Flattens Zod issues to { field: message } for form display. */
export function toFieldErrors(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_";
    fields[key] ??= issue.message;
  }
  return fields;
}

export function parseOrThrow<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const fields = toFieldErrors(result.error);
    throw Errors.badRequest(Object.values(fields)[0] ?? "Invalid request", { fields });
  }
  return result.data;
}
