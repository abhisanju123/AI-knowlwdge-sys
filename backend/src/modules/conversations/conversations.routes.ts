import { Router } from 'express';
import { validate } from '../../http/middleware/validate.js';
import { create, getById, list, postMessage, remove } from './conversations.controller.js';
import { conversationIdParamsSchema, sendMessageBodySchema } from './conversations.schema.js';

export const conversationsRouter = Router();

// Chat history of the authenticated user (acting through the team of their API key).
// GET    /api/v1/conversations                 -> own conversations, newest first
// POST   /api/v1/conversations                 -> start an empty conversation        -> 201
// GET    /api/v1/conversations/:id             -> the conversation with its messages
// DELETE /api/v1/conversations/:id             -> delete it                           -> 204
// POST   /api/v1/conversations/:id/messages    -> ask a question; stores question and answer -> 201
// Someone else's conversation is a 404, exactly like one that does not exist.
conversationsRouter.get('/', list);
conversationsRouter.post('/', create);
conversationsRouter.get('/:id', validate({ params: conversationIdParamsSchema }), getById);
conversationsRouter.delete('/:id', validate({ params: conversationIdParamsSchema }), remove);
conversationsRouter.post(
  '/:id/messages',
  validate({ params: conversationIdParamsSchema, body: sendMessageBodySchema }),
  postMessage,
);
