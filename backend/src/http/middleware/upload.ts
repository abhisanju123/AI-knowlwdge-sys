import multer from 'multer';
import { env } from '../../config/env.js';
import { ALLOWED_EXTENSIONS } from '../../modules/ingestion/fileValidation.js';
import { UnsupportedMediaTypeError } from '../../shared/errors/AppError.js';

/** Name of the multipart field that carries the document. */
export const UPLOAD_FIELD = 'file';

/**
 * Multipart parsing with hard limits. Files are held in memory (bounded by the size limit)
 * and never written to disk, so there is nothing to clean up and no path to traverse.
 * This is only the first line of defence: the ingestion service re-validates the real
 * content (signature, encoding, structure) on the server.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: env.INGEST_MAX_FILE_BYTES,
    files: 1,
    fields: 12,
    fieldSize: 8 * 1024,
    parts: 14,
  },
  fileFilter: (_req, file, callback) => {
    const name = file.originalname.toLowerCase();
    if (ALLOWED_EXTENSIONS.some((extension) => name.endsWith(extension))) {
      callback(null, true);
    } else {
      callback(
        new UnsupportedMediaTypeError(
          `Unsupported file type. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}`,
        ),
      );
    }
  },
});

export const uploadSingleDocument = upload.single(UPLOAD_FIELD);
