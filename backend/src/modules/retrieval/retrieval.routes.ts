import { Router } from 'express';
import { validate } from '../../http/middleware/validate.js';
import { search } from './retrieval.controller.js';
import { searchBodySchema } from './retrieval.schema.js';

export const retrievalRouter = Router();

// POST /api/v1/search -> relevant sections (with citation metadata) from documents the
// caller's team may read. An empty `results` array means nothing relevant was found.
retrievalRouter.post('/', validate({ body: searchBodySchema }), search);
