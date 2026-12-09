import type { ErrorRequestHandler } from 'express';
import { AppError } from '../../shared/errors/AppError.js';

interface HttpLikeError extends Error {
  status?: number;
  statusCode?: number;
  type?: string;
  /** Set by multer (multipart upload) errors, e.g. LIMIT_FILE_SIZE. */
  code?: string;
}

/** Maps multer (multipart upload) limit violations to client errors. */
function fromMulterError(err: HttpLikeError): AppError | null {
  if (err.name !== 'MulterError') return null;
  switch (err.code) {
    case 'LIMIT_FILE_SIZE':
      return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Uploaded file is too large');
    case 'LIMIT_FILE_COUNT':
    case 'LIMIT_UNEXPECTED_FILE':
      return new AppError(400, 'INVALID_UPLOAD', 'Upload exactly one file in the "file" field');
    case 'LIMIT_FIELD_COUNT':
    case 'LIMIT_FIELD_KEY':
    case 'LIMIT_FIELD_VALUE':
    case 'LIMIT_PART_COUNT':
      return new AppError(400, 'INVALID_UPLOAD', 'Upload contains too many or oversized fields');
    default:
      return new AppError(400, 'INVALID_UPLOAD', 'Invalid upload');
  }
}

/** Maps errors thrown by Express body parsing (invalid JSON, payload too large, ...). */
function fromBodyParserError(err: HttpLikeError): AppError | null {
  const multer = fromMulterError(err);
  if (multer) return multer;

  switch (err.type) {
    case 'entity.parse.failed':
      return new AppError(400, 'INVALID_JSON', 'Request body is not valid JSON');
    case 'entity.too.large':
      return new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    default:
      return null;
  }
}

/**
 * Single place where every error becomes an HTTP response.
 * Response shape: { error: { code, message, details?, requestId } }
 * Unexpected errors never leak internals to the client; they are logged with the request id.
 */
// Express identifies error middleware by its four-argument signature, so `_next` must stay.
export const errorHandler: ErrorRequestHandler = (err: unknown, req, res, _next) => {
  const appError =
    err instanceof AppError ? err : err instanceof Error ? fromBodyParserError(err) : null;

  if (appError) {
    res.status(appError.statusCode).json({
      error: {
        code: appError.code,
        message: appError.message,
        ...(appError.details !== undefined ? { details: appError.details } : {}),
        requestId: req.id,
      },
    });
    return;
  }

  req.log.error({ err }, 'Unhandled error');
  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'An unexpected error occurred',
      requestId: req.id,
    },
  });
};
