import { validationError } from './errors.js';

/** Parse input with a Zod schema, converting failures into the API error envelope. */
export function parseWithSchema(schema, input, message) {
  const result = schema.safeParse(input);
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({
      field: issue.path.length > 0 ? issue.path.join('.') : '(root)',
      message: issue.message,
    }));
    throw validationError(details, message);
  }
  return result.data;
}
