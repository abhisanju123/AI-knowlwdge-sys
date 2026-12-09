import type { Request, Response } from 'express';
import { getValidated } from '../../http/middleware/validate.js';
import { auditContext } from '../audit/audit.service.js';
import { requirePrincipal } from '../auth/principal.js';
import type { conversationIdParamsSchema, sendMessageBodySchema } from './conversations.schema.js';
import {
  createConversation,
  deleteConversation,
  getConversation,
  listConversations,
  sendMessage,
} from './conversations.service.js';

export async function list(req: Request, res: Response): Promise<void> {
  res.json({ conversations: await listConversations(requirePrincipal(req)) });
}

export async function create(req: Request, res: Response): Promise<void> {
  res.status(201).json({ conversation: await createConversation(requirePrincipal(req)) });
}

export async function getById(req: Request, res: Response): Promise<void> {
  const { params } = getValidated<{ params: typeof conversationIdParamsSchema }>(res);
  res.json(await getConversation(requirePrincipal(req), params.id));
}

export async function remove(req: Request, res: Response): Promise<void> {
  const { params } = getValidated<{ params: typeof conversationIdParamsSchema }>(res);
  await deleteConversation(requirePrincipal(req), params.id);
  res.status(204).end();
}

export async function postMessage(req: Request, res: Response): Promise<void> {
  const { params, body } = getValidated<{
    params: typeof conversationIdParamsSchema;
    body: typeof sendMessageBodySchema;
  }>(res);
  const result = await sendMessage(
    requirePrincipal(req),
    params.id,
    body.question,
    auditContext(req),
  );
  res.status(201).json(result);
}
