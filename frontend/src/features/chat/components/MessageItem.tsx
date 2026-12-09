import { Bot, CircleHelp, Lock, User } from 'lucide-react';
import { Alert, AlertDescription } from '@/components/ui/alert';
import type { ChatMessage, Citation } from '../types';
import { AnswerText } from './AnswerText';
import { CitationCard } from './CitationCard';

interface MessageItemProps {
  message: ChatMessage;
  onOpenCitation: (citation: Citation) => void;
}

export function MessageItem({ message, onOpenCitation }: MessageItemProps) {
  if (message.role === 'user') {
    return (
      <div className="flex justify-end gap-2" data-testid="message-user">
        <div className="bg-primary text-primary-foreground max-w-[85%] rounded-2xl rounded-br-sm px-3.5 py-2 text-sm whitespace-pre-wrap">
          {message.content}
        </div>
        <User className="text-muted-foreground mt-1 size-5 shrink-0" aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className="flex gap-2" data-testid="message-assistant">
      <Bot className="text-muted-foreground mt-1 size-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 max-w-[90%] space-y-3 text-sm">
        {message.withheld ? (
          <Alert variant="info">
            <AlertDescription className="flex items-center gap-2">
              <Lock className="size-4 shrink-0" />
              {message.content}
            </AlertDescription>
          </Alert>
        ) : message.answered === false ? (
          <div className="bg-muted/50 space-y-1 rounded-2xl rounded-bl-sm border px-3.5 py-2.5">
            <p className="flex items-center gap-2 font-medium">
              <CircleHelp className="size-4" />
              {message.content}
            </p>
            <p className="text-muted-foreground text-xs">
              The documents available to your team do not answer this question.
            </p>
          </div>
        ) : (
          <>
            <div className="bg-card rounded-2xl rounded-bl-sm border px-3.5 py-2.5">
              <AnswerText
                text={message.content}
                citations={message.citations}
                onOpenCitation={onOpenCitation}
              />
            </div>
            {message.citations.length > 0 && (
              <section aria-label="Sources" className="space-y-2">
                <h3 className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
                  Sources
                </h3>
                <ul className="space-y-2">
                  {message.citations.map((citation) => (
                    <CitationCard
                      key={`${citation.source}-${citation.documentId}-${citation.sectionId}`}
                      citation={citation}
                      onOpen={onOpenCitation}
                    />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
