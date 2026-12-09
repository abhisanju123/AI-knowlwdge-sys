import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage } from '@/lib/api/client';
import { createConversation, getConversation, sendMessage } from './api';
import type { ChatMessage } from './types';

interface Thread {
  id: string;
  messages: ChatMessage[];
}

interface Failure {
  question: string;
  message: string;
  conversationId: string | null;
}

interface UseChatOptions {
  /** The conversation in the URL, or undefined for a new chat. */
  conversationId: string | undefined;
  /** Moves the URL to a conversation (after a new chat got its first answer). */
  openConversation: (id: string) => void;
  /** Called after the stored conversations changed (the list must refresh). */
  onChanged: () => void;
}

/**
 * State of the chat screen: the messages of the open conversation, the question being
 * answered, and the last failure. The server is the source of truth: messages come from it.
 */
export function useChat({ conversationId, openConversation, onChanged }: UseChatOptions) {
  const [thread, setThread] = useState<Thread | null>(null);
  const [loadError, setLoadError] = useState<{ id: string; message: string } | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);

  const heldId = useRef<string | null>(null);
  useEffect(() => {
    heldId.current = thread?.id ?? null;
  });

  // Load the conversation named in the URL, unless this screen already holds it.
  useEffect(() => {
    if (!conversationId || heldId.current === conversationId) return;
    const controller = new AbortController();
    getConversation(conversationId, controller.signal)
      .then((detail) => {
        setThread({ id: detail.conversation.id, messages: detail.messages });
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoadError({ id: conversationId, message: errorMessage(err) });
      });
    return () => controller.abort();
  }, [conversationId, reloadToken]);

  const retryLoad = useCallback(() => {
    setLoadError(null);
    setReloadToken((token) => token + 1);
  }, []);

  const send = useCallback(
    async (question: string) => {
      setPending(question);
      setFailure(null);
      let id = conversationId ?? null;
      try {
        if (!id) id = (await createConversation()).id;
        const result = await sendMessage(id, question);
        const target = id;
        setThread((previous) => ({
          id: target,
          messages: [
            ...(previous?.id === target ? previous.messages : []),
            result.userMessage,
            result.assistantMessage,
          ],
        }));
        onChanged();
        if (!conversationId) openConversation(target);
      } catch (err) {
        setFailure({ question, message: errorMessage(err), conversationId: id });
        if (!conversationId && id) {
          // The conversation exists now (empty); open it so "Try again" asks in it.
          setThread({ id, messages: [] });
          onChanged();
          openConversation(id);
        }
      } finally {
        setPending(null);
      }
    },
    [conversationId, onChanged, openConversation],
  );

  const ready = conversationId ? thread?.id === conversationId : true;
  const messages = conversationId && ready && thread ? thread.messages : [];

  return {
    messages,
    loading: Boolean(conversationId) && !ready && loadError?.id !== conversationId,
    loadError: loadError && loadError.id === conversationId ? loadError.message : null,
    retryLoad,
    pendingQuestion: pending,
    failure: failure && failure.conversationId === (conversationId ?? null) ? failure : null,
    send,
  };
}
