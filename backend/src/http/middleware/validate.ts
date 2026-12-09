import type { RequestHandler, Response } from 'express';
import type { z, ZodType } from 'zod';
import { ValidationError } from '../../shared/errors/AppError.js';

interface ValidationSchemas {
  body?: ZodType;
  query?: ZodType;
  params?: ZodType;
}

type Validated<S extends ValidationSchemas> = {
  [K in keyof S]: S[K] extends ZodType ? z.infer<S[K]> : never;
};

/**
 * Validates request parts with Zod. On success the parsed (typed, coerced) values are
 * stored in `res.locals.validated`; read them with `getValidated`. On failure a
 * ValidationError (HTTP 400) is raised and handled by the central error handler.
 */
export function validate(schemas: ValidationSchemas): RequestHandler {
  return (req, res, next) => {
    const validated: Record<string, unknown> = {};
    const issues: { location: string; path: string; message: string }[] = [];

    for (const location of ['body', 'query', 'params'] as const) {
      const schema = schemas[location];
      if (!schema) continue;

      const result = schema.safeParse(req[location]);
      if (result.success) {
        validated[location] = result.data;
      } else {
        issues.push(
          ...result.error.issues.map((issue) => ({
            location,
            path: issue.path.join('.'),
            message: issue.message,
          })),
        );
      }
    }

    if (issues.length > 0) {
      next(new ValidationError('Request validation failed', issues));
      return;
    }

    res.locals.validated = validated;
    next();
  };
}

/** Typed accessor for the values stored by `validate`. */
export function getValidated<S extends ValidationSchemas>(res: Response): Validated<S> {
  return res.locals.validated as Validated<S>;
}
