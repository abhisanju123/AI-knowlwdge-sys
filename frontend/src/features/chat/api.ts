import { apiClient, SLOW_REQUEST_TIMEOUT_MS } from '@/lib/api/client';
import type { Conversation, ConversationDetail, SendMessageResult } from './types';

export async function listConversations(signal?: AbortSignal): Promise<Conversation[]> {
  const response = await apiClient.get<{ conversations: Conversation[] }>('/conversations', {
    signal,
  });
  return response.data.conversations;
}

export async function createConversation(): Promise<Conversation> {
  const response = await apiClient.post<{ conversation: Conversation }>('/conversations');
  return response.data.conversation;
}

export async function getConversation(
  id: string,
  signal?: AbortSignal,
): Promise<ConversationDetail> {
  const response = await apiClient.get<ConversationDetail>(`/conversations/${id}`, { signal });
  return response.data;
}

export async function deleteConversation(id: string): Promise<void> {
  await apiClient.delete(`/conversations/${id}`);
}

/** Asks the agent. Answering calls a language model, so this can take a while. */
export async function sendMessage(id: string, question: string): Promise<SendMessageResult> {
  const response = await apiClient.post<SendMessageResult>(
    `/conversations/${id}/messages`,
    { question },
    { timeout: SLOW_REQUEST_TIMEOUT_MS },
  );
  return response.data;
}
