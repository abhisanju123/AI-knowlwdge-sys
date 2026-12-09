import { describe, expect, it, vi } from 'vitest';
import { ChatError } from '../../src/ai/llm/chatModel.js';
import { createOllamaChatModel } from '../../src/ai/llm/ollamaChatModel.js';

const reply = (body: unknown, status = 200): Response =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const chat = (fetchImpl: unknown, model = 'llama3.2') =>
  createOllamaChatModel({ model, fetchImpl: fetchImpl as typeof fetch });

describe('createOllamaChatModel', () => {
  it('sends deterministic, non-streaming requests with the JSON schema and returns the text', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(reply({ message: { content: '{"ok":true}' } })));
    const schema = { type: 'object' };

    const text = await chat(fetchImpl).complete([{ role: 'user', content: 'hi' }], {
      jsonSchema: schema,
    });

    expect(text).toBe('{"ok":true}');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toMatch(/\/api\/chat$/);
    expect(JSON.parse(String(init.body))).toEqual({
      model: 'llama3.2',
      messages: [{ role: 'user', content: 'hi' }],
      stream: false,
      format: schema,
      options: { temperature: 0, seed: 7 },
    });
  });

  it('omits the format when no schema is given', async () => {
    const fetchImpl = vi.fn(() => Promise.resolve(reply({ message: { content: 'hello' } })));
    await chat(fetchImpl).complete([{ role: 'user', content: 'hi' }]);
    const body = JSON.parse(
      String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body),
    );
    expect(body).not.toHaveProperty('format');
  });

  it('wraps network failures, timeouts, HTTP errors and malformed replies in ChatError', async () => {
    const failures = [
      () => Promise.reject(new TypeError('fetch failed')),
      () => Promise.reject(new DOMException('timed out', 'TimeoutError')),
      () => Promise.resolve(reply('model not found', 404)),
      () => Promise.resolve(reply('<html>not json</html>')),
      () => Promise.resolve(reply({ message: {} })),
      () => Promise.resolve(reply({})),
    ];
    for (const failure of failures) {
      await expect(chat(failure).complete([{ role: 'user', content: 'x' }])).rejects.toBeInstanceOf(
        ChatError,
      );
    }
  });
});
