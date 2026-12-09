import { History, Loader2, MessageSquareText } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { EmptyState, ErrorState, ListSkeleton } from '@/components/states';
import { Button } from '@/components/ui/button';
import { listConversations } from '@/features/chat/api';
import { ChatComposer } from '@/features/chat/components/ChatComposer';
import { ConversationList } from '@/features/chat/components/ConversationList';
import { MessageItem } from '@/features/chat/components/MessageItem';
import type { Citation } from '@/features/chat/types';
import { useChat } from '@/features/chat/useChat';
import {
  SectionDialog,
  type SectionTarget,
} from '@/features/documents/components/SectionDialog';
import { useAsync } from '@/hooks/useAsync';
import { cn } from '@/lib/utils';

export function ChatPage() {
  const { conversationId } = useParams();
  const navigate = useNavigate();
  const conversations = useAsync(listConversations, 'conversations');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [source, setSource] = useState<SectionTarget | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const openConversation = useCallback((id: string) => navigate(`/chat/${id}`), [navigate]);
  const chat = useChat({
    conversationId,
    openConversation,
    onChanged: conversations.reload,
  });

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ block: 'end' });
  }, [chat.messages.length, chat.pendingQuestion, chat.failure]);

  function openCitation(citation: Citation) {
    if (!citation.sectionId) return;
    setSource({
      documentId: citation.documentId,
      sectionId: citation.sectionId,
      label: citation.sectionTitle,
    });
  }

  const isEmpty = chat.messages.length === 0 && !chat.pendingQuestion && !chat.failure;

  return (
    <div className="flex h-full min-h-0">
      <aside
        className={cn(
          'bg-sidebar flex w-72 shrink-0 flex-col gap-2 border-r p-3',
          historyOpen ? 'max-md:absolute max-md:inset-y-0 max-md:z-30 max-md:shadow-lg' : 'max-md:hidden',
        )}
      >
        <ConversationList
          conversations={conversations.data}
          loading={conversations.loading}
          error={conversations.error}
          onRetry={conversations.reload}
          onDeleted={(id) => {
            conversations.reload();
            if (id === conversationId) navigate('/chat');
          }}
        />
      </aside>

      <section className="flex min-w-0 flex-1 flex-col" aria-label="Chat">
        <div className="flex items-center gap-2 border-b px-4 py-2 md:hidden">
          <Button variant="outline" size="sm" onClick={() => setHistoryOpen((open) => !open)}>
            <History />
            History
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-3xl space-y-4 p-4">
            {chat.loading && <ListSkeleton rows={3} />}
            {chat.loadError && (
              <>
                <ErrorState
                  title="Could not open this conversation"
                  message={chat.loadError}
                  onRetry={chat.retryLoad}
                />
                <Link to="/chat" className="text-primary text-sm underline-offset-4 hover:underline">
                  Start a new chat
                </Link>
              </>
            )}

            {isEmpty && !chat.loading && !chat.loadError && (
              <EmptyState
                icon={<MessageSquareText className="size-10" />}
                title="Ask about your company's documents"
                description="Every answer names the document and section it comes from. If your team's documents don't answer a question, you'll get “I don't know” instead of a guess."
                action={
                  <Link
                    to="/documents"
                    className="text-primary text-sm underline-offset-4 hover:underline"
                  >
                    Browse the documents you can ask about
                  </Link>
                }
              />
            )}

            {chat.messages.map((message) => (
              <MessageItem key={message.id} message={message} onOpenCitation={openCitation} />
            ))}

            {chat.pendingQuestion && (
              <>
                <div className="flex justify-end" data-testid="message-user">
                  <div className="bg-primary text-primary-foreground max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2 text-sm whitespace-pre-wrap">
                    {chat.pendingQuestion}
                  </div>
                </div>
                <p
                  role="status"
                  className="text-muted-foreground flex items-center gap-2 text-sm"
                >
                  <Loader2 className="size-4 animate-spin" />
                  Searching your documents...
                </p>
              </>
            )}

            {chat.failure && (
              <ErrorState
                title="The question could not be answered"
                message={chat.failure.message}
                onRetry={() => void chat.send(chat.failure!.question)}
              />
            )}
            <div ref={bottomRef} />
          </div>
        </div>

        <div className="border-t p-4">
          <div className="mx-auto w-full max-w-3xl">
            <ChatComposer
              disabled={chat.pendingQuestion !== null || chat.loading || Boolean(chat.loadError)}
              onSend={(question) => void chat.send(question)}
            />
          </div>
        </div>
      </section>

      <SectionDialog target={source} onClose={() => setSource(null)} />
    </div>
  );
}
