import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getMe } from '@/features/auth/api';
import {
  createConversation,
  getConversation,
  listConversations,
  sendMessage,
} from '@/features/chat/api';
import { getSection } from '@/features/documents/api';
import { ApiError } from '@/lib/api/client';
import { makeCitation, makeConversation, makeMe, makeMessage } from '@/test/fixtures';
import { renderApp } from '@/test/renderApp';

vi.mock('@/features/auth/api');
vi.mock('@/features/chat/api');
vi.mock('@/features/documents/api');

const QUESTION = 'How many days of annual leave do I get?';

function answer(overrides = {}) {
  return {
    conversation: makeConversation(),
    userMessage: makeMessage({ id: 'u1', role: 'user', content: QUESTION, answered: null, citations: [] }),
    assistantMessage: makeMessage({ id: 'a1', ...overrides }),
  };
}

async function ask(question = QUESTION) {
  await userEvent.type(await screen.findByLabelText('Your question'), question);
  await userEvent.click(screen.getByRole('button', { name: /send question/i }));
}

beforeEach(() => {
  vi.mocked(getMe).mockResolvedValue(makeMe('member', 'hr'));
  vi.mocked(listConversations).mockResolvedValue([]);
  vi.mocked(createConversation).mockResolvedValue(makeConversation());
});

describe('chat page', () => {
  it('shows an empty state and cannot send an empty question', async () => {
    renderApp('/chat');

    expect(await screen.findByText(/ask about your company's documents/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /send question/i })).toBeDisabled();
  });

  it('shows the answer with the document and section it cites', async () => {
    vi.mocked(sendMessage).mockResolvedValue(answer());
    const { router } = renderApp('/chat');

    await ask();

    expect(await screen.findByTestId('message-assistant')).toHaveTextContent(
      'Employees receive 24 days of annual leave',
    );
    const citation = screen.getByTestId('citation');
    expect(citation).toHaveTextContent('Leave Policy');
    expect(citation).toHaveTextContent('Annual leave');
    expect(sendMessage).toHaveBeenCalledWith('conv-1', QUESTION);
    expect(router.state.location.pathname).toBe('/chat/conv-1');
  });

  it('shows "I don\'t know" for a question the documents do not answer', async () => {
    vi.mocked(sendMessage).mockResolvedValue(
      answer({ content: "I don't know.", answered: false, citations: [] }),
    );
    renderApp('/chat');

    await ask('What is the CEO salary?');

    expect(await screen.findByText("I don't know.")).toBeInTheDocument();
    expect(screen.queryByTestId('citation')).not.toBeInTheDocument();
  });

  it('shows the error and retries the same question', async () => {
    vi.mocked(sendMessage)
      .mockRejectedValueOnce(new ApiError('The assistant is unavailable.', 503, 'UNAVAILABLE'))
      .mockResolvedValueOnce(answer());
    renderApp('/chat');

    await ask();
    expect(await screen.findByText('The assistant is unavailable.')).toBeInTheDocument();
    expect(screen.getByText('The question could not be answered')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /try again/i }));

    expect(await screen.findByTestId('citation')).toBeInTheDocument();
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenLastCalledWith('conv-1', QUESTION);
    expect(createConversation).toHaveBeenCalledTimes(1);
  });

  it('opens an authorized section from a citation', async () => {
    vi.mocked(sendMessage).mockResolvedValue(answer());
    vi.mocked(getSection).mockResolvedValue({
      id: 'sec-1',
      ordinal: 1,
      level: 2,
      heading: 'Annual leave',
      sectionPath: 'Leave Policy > Annual leave',
      pageStart: null,
      pageEnd: null,
      documentId: 'doc-1',
      documentName: 'Leave Policy',
      version: 2,
      passages: [{ ordinal: 1, content: 'Full text of the annual leave section.', pageStart: null }],
    });
    renderApp('/chat');
    await ask();

    await userEvent.click(
      await screen.findByRole('button', { name: /open source 1: leave policy/i }),
    );

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Full text of the annual leave section.')).toBeInTheDocument();
    expect(getSection).toHaveBeenCalledWith('doc-1', 'sec-1', expect.any(AbortSignal));
  });

  it('shows "not found" when the server refuses a section', async () => {
    vi.mocked(sendMessage).mockResolvedValue(answer());
    vi.mocked(getSection).mockRejectedValue(new ApiError('Section not found.', 404, 'NOT_FOUND'));
    renderApp('/chat');
    await ask();

    await userEvent.click(
      await screen.findByRole('button', { name: /open source 1: leave policy/i }),
    );

    const dialog = await screen.findByRole('dialog');
    expect(await within(dialog).findByText('Section not found.')).toBeInTheDocument();
  });

  it('loads a stored conversation and hides a withheld answer', async () => {
    vi.mocked(getConversation).mockResolvedValue({
      conversation: makeConversation(),
      messages: [
        makeMessage({ id: 'u1', role: 'user', content: QUESTION, answered: null, citations: [] }),
        makeMessage({
          id: 'a1',
          content: 'This answer is no longer available to your team.',
          withheld: true,
          citations: [],
        }),
      ],
    });
    renderApp('/chat/conv-1');

    expect(
      await screen.findByText('This answer is no longer available to your team.'),
    ).toBeInTheDocument();
    expect(screen.getByText(QUESTION)).toBeInTheDocument();
    expect(screen.queryByTestId('citation')).not.toBeInTheDocument();
  });

  it('shows an error when a conversation cannot be opened', async () => {
    vi.mocked(getConversation).mockRejectedValue(
      new ApiError('Conversation not found.', 404, 'NOT_FOUND'),
    );
    renderApp('/chat/other-id');

    expect(await screen.findByText('Conversation not found.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /start a new chat/i })).toBeInTheDocument();
  });

  it('lists past conversations and opens one', async () => {
    vi.mocked(listConversations).mockResolvedValue([
      makeConversation({ id: 'conv-9', title: 'Leave question' }),
    ]);
    vi.mocked(getConversation).mockResolvedValue({
      conversation: makeConversation({ id: 'conv-9', title: 'Leave question' }),
      messages: [makeMessage({ id: 'a9', citations: [makeCitation()] })],
    });
    const { router } = renderApp('/chat');

    await userEvent.click(await screen.findByText('Leave question'));

    await waitFor(() => expect(router.state.location.pathname).toBe('/chat/conv-9'));
    expect(await screen.findByTestId('citation')).toBeInTheDocument();
  });
});
