import { Router } from 'express';
import { validate } from '../../http/middleware/validate.js';
import { ask } from './agent.controller.js';
import { askBodySchema } from './agent.schema.js';

export const agentRouter = Router();

// POST /api/v1/ask -> an answer with citations, or exactly "I don't know"
agentRouter.post('/', validate({ body: askBodySchema }), ask);
