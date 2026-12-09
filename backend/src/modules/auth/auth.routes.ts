import { Router } from 'express';
import { me } from './auth.controller.js';

export const authRouter = Router();

// GET /api/v1/auth/me -> who the server thinks you are (derived from your API key)
authRouter.get('/me', me);
