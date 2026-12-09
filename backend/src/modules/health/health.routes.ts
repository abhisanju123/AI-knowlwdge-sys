import { Router } from 'express';
import { liveness, readiness } from './health.controller.js';

export const healthRouter = Router();

// GET /api/v1/health        -> liveness (no dependency checks)
// GET /api/v1/health/ready  -> readiness (PostgreSQL + Ollama)
healthRouter.get('/', liveness);
healthRouter.get('/ready', readiness);
