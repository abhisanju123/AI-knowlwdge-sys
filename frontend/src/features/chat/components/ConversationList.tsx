import { MessageSquare, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { NavLink } from 'react-router-dom';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { ErrorState, ListSkeleton } from '@/components/states';
import { buttonVariants, Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { deleteConversation } from '../api';
import type { Conversation } from '../types';

interface ConversationListProps {
  conversations: Conversation[] | undefined;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  /** Called after a conversation was deleted on the server. */
  onDeleted: (id: string) => void;
}

/** Conversation history of the signed-in user, newest first. */
export function ConversationList({
  conversations,
  loading,
  error,
  onRetry,
  onDeleted,
}: ConversationListProps) {
  const [toDelete, setToDelete] = useState<Conversation | null>(null);

  return (
    <nav aria-label="Conversation history" className="flex min-h-0 flex-1 flex-col gap-2">
      <NavLink
        to="/chat"
        end
        className={cn(buttonVariants({ variant: 'outline' }), 'w-full justify-start')}
      >
        <Plus />
        New chat
      </NavLink>

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
        {error && <ErrorState title="History unavailable" message={error} onRetry={onRetry} />}
        {loading && !conversations && <ListSkeleton rows={3} />}
        {conversations?.length === 0 && (
          <p className="text-muted-foreground px-2 py-4 text-center text-xs">
            No conversations yet. Ask your first question.
          </p>
        )}
        {conversations?.map((conversation) => (
          <div key={conversation.id} className="group flex items-center gap-1">
            <NavLink
              to={`/chat/${conversation.id}`}
              className={({ isActive }) =>
                cn(
                  'hover:bg-muted flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-sm',
                  isActive && 'bg-muted font-medium',
                )
              }
            >
              <MessageSquare className="text-muted-foreground size-4 shrink-0" />
              <span className="truncate">{conversation.title}</span>
            </NavLink>
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={`Delete conversation: ${conversation.title}`}
              onClick={() => setToDelete(conversation)}
            >
              <Trash2 />
            </Button>
          </div>
        ))}
      </div>

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => !open && setToDelete(null)}
        title="Delete this conversation?"
        description={`"${toDelete?.title ?? ''}" and its answers will be permanently deleted.`}
        confirmLabel="Delete conversation"
        onConfirm={async () => {
          if (!toDelete) return;
          await deleteConversation(toDelete.id);
          onDeleted(toDelete.id);
        }}
      />
    </nav>
  );
}
