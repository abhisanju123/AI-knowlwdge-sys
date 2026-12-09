import { Fragment } from 'react';
import type { Citation } from '../types';

interface AnswerTextProps {
  text: string;
  citations: Citation[];
  onOpenCitation: (citation: Citation) => void;
}

/**
 * The answer as plain text. A marker such as "[1]" that matches a citation becomes a button that
 * opens that source; markers without a matching citation stay plain text (they are never links).
 */
export function AnswerText({ text, citations, onOpenCitation }: AnswerTextProps) {
  return (
    <p className="leading-relaxed whitespace-pre-wrap">
      {text.split(/(\[\d+\])/g).map((part, index) => {
        const marker = /^\[(\d+)\]$/.exec(part);
        const citation = marker
          ? citations.find((candidate) => candidate.source === Number(marker[1]))
          : undefined;
        if (!citation) return <Fragment key={index}>{part}</Fragment>;
        return (
          <button
            key={index}
            type="button"
            onClick={() => onOpenCitation(citation)}
            aria-label={`Open source ${citation.source}: ${citation.documentName}, ${citation.sectionTitle}`}
            className="text-primary mx-0.5 rounded px-0.5 align-baseline text-xs font-semibold underline-offset-2 hover:underline focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            {part}
          </button>
        );
      })}
    </p>
  );
}
