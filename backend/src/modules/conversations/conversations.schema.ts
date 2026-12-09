import { z } from 'zod';
import { askBodySchema, citationSchema } from '../agent/agent.schema.js';

export const conversationIdParamsSchema = z.object({ id: z.uuid() });

/** `POST /conversations/:id/messages`: the same body as `POST /ask`. */
export const sendMessageBodySchema = askBodySchema;

// Response shapes (the single source for the OpenAPI document and the tests).

const isoDateTime = z.iso.datetime();

export const conversationSchema = z.object({
  id: z.uuid(),
  title: z.string(),
  createdAt: isoDateTime,
  updatedAt: isoDateTime,
});

export const messageSchema = z.object({
  id: z.uuid(),
  role: z.enum(['user', 'assistant']),
  content: z.string(),
  /** Assistant messages only: false for "I don't know". */
  answered: z.boolean().nullable(),
  citations: z.array(citationSchema),
  /** True when the answer is hidden because the team can no longer read one of its sources. */
  withheld: z.boolean(),
  createdAt: isoDateTime,
});

export const conversationListResponseSchema = z.object({
  conversations: z.array(conversationSchema),
});
export const conversationResponseSchema = z.object({ conversation: conversationSchema });
export const conversationDetailResponseSchema = z.object({
  conversation: conversationSchema,
  messages: z.array(messageSchema),
});
export const sendMessageResponseSchema = z.object({
  conversation: conversationSchema,
  userMessage: messageSchema,
  assistantMessage: messageSchema,
});
