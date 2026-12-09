import type { RequestHandler } from 'express';
import { NotFoundError } from '../../shared/errors/AppError.js';

/** Catch-all for unmatched routes; forwards a 404 to the error handler. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new NotFoundError(`Route ${req.method} ${req.path} not found`));
};
