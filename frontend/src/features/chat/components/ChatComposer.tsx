import { SendHorizontal } from 'lucide-react';
import { useState, type FormEvent, type KeyboardEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';

/** Same limit the API enforces (MAX_QUESTION_LENGTH); the server stays the authority. */
export const MAX_QUESTION_LENGTH = 1000;

interface ChatComposerProps {
  disabled: boolean;
  onSend: (question: string) => void;
}

export function ChatComposer({ disabled, onSend }: ChatComposerProps) {
  const [text, setText] = useState('');
  const question = text.trim();
  const canSend = !disabled && question.length > 0 && question.length <= MAX_QUESTION_LENGTH;

  function submit(event?: FormEvent) {
    event?.preventDefault();
    if (!canSend) return;
    onSend(question);
    setText('');
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      submit();
    }
  }

  return (
    <form onSubmit={submit} className="space-y-1">
      <div className="flex items-end gap-2">
        <Textarea
          aria-label="Your question"
          placeholder="Ask a question about your company documents..."
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          rows={1}
          maxLength={MAX_QUESTION_LENGTH}
          className="max-h-40 min-h-10 resize-none"
        />
        <Button type="submit" size="lg" disabled={!canSend} aria-label="Send question">
          <SendHorizontal />
          Send
        </Button>
      </div>
      <p className="text-muted-foreground text-right text-xs">
        {text.length}/{MAX_QUESTION_LENGTH} &middot; Enter to send, Shift+Enter for a new line
      </p>
    </form>
  );
}
