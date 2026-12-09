import { Router } from 'express';
import { validate } from '../../http/middleware/validate.js';
import { list } from './sources.controller.js';
import { listSourcesQuerySchema } from './sources.schema.js';

export const sourcesRouter = Router();

// GET /api/v1/sources -> one page of the sources (ready documents) the caller's team may read
sourcesRouter.get('/', validate({ query: listSourcesQuerySchema }), list);
