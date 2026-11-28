import { Errors } from "../utils/errors.js";

/** Flattens Zod issues to { field: message } for form display. */
export function toFieldErrors(error) {
  const fields = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "_";
    fields[key] ??= issue.message;
  }
  return fields;
}

export function parseOrThrow(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    const fields = toFieldErrors(result.error);
    throw Errors.badRequest(Object.values(fields)[0] ?? "Invalid request", { fields });
  }
  return result.data;
}

/** Express middleware: validates req[source] and replaces it with parsed data on req.valid[source]. */
export const validate = (schema, source = "body") => (req, _res, next) => {
  req.valid ??= {};
  req.valid[source] = parseOrThrow(schema, req[source]);
  next();
};
