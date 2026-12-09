import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { makeCitation, makeMessage } from '@/test/fixtures';
import { MessageItem } from './MessageItem';

function renderMessage(message = makeMessage(), onOpenCitation = vi.fn()) {
  render(
    <MemoryRouter>
      <MessageItem message={message} onOpenCitation={onOpenCitation} />
    </MemoryRouter>,
  );
  return onOpenCitation;
}

describe('MessageItem', () => {
  it('shows the document and the section of every citation', () => {
    renderMessage();

    const citation = screen.getByTestId('citation');
    expect(citation).toHaveTextContent('Leave Policy');
    expect(citation).toHaveTextContent('Leave Policy > Annual leave');
    expect(citation).toHaveTextContent('Version 2');
    expect(citation).toHaveTextContent('Annual leave is 24 working days per year.');
  });

  it('turns a matching [n] marker into a button that opens that source', async () => {
    const onOpen = renderMessage();

    await userEvent.click(screen.getByRole('button', { name: /open source 1: leave policy/i }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'doc-1' }));
  });

  it('leaves a marker without a matching citation as plain text', () => {
    renderMessage(makeMessage({ content: 'Maybe [7].', citations: [makeCitation()] }));

    expect(screen.getByText(/Maybe \[7\]\./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /open source 7/i })).not.toBeInTheDocument();
  });

  it('shows "I don\'t know" without sources', () => {
    renderMessage(
      makeMessage({ content: "I don't know.", answered: false, citations: [] }),
    );

    expect(screen.getByText("I don't know.")).toBeInTheDocument();
    expect(screen.queryByTestId('citation')).not.toBeInTheDocument();
    expect(screen.queryByText('Sources')).not.toBeInTheDocument();
  });

  it('shows a withheld answer as a notice, without its sources', () => {
    renderMessage(
      makeMessage({ content: 'This answer is no longer available.', withheld: true }),
    );

    expect(screen.getByText('This answer is no longer available.')).toBeInTheDocument();
    expect(screen.queryByTestId('citation')).not.toBeInTheDocument();
    expect(screen.queryByText('Employees receive 24 days')).not.toBeInTheDocument();
  });

  it('renders answer text as text, never as HTML', () => {
    const attack = '<img src=x onerror=alert(1)> <b>bold</b>';
    const { container } = render(
      <MemoryRouter>
        <MessageItem
          message={makeMessage({ content: attack, citations: [] })}
          onOpenCitation={vi.fn()}
        />
      </MemoryRouter>,
    );

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container).toHaveTextContent(attack);
  });

  it('shows the question of the user', () => {
    renderMessage(makeMessage({ role: 'user', content: 'How many leave days?', citations: [] }));

    expect(screen.getByTestId('message-user')).toHaveTextContent('How many leave days?');
  });
});
