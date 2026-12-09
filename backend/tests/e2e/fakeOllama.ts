import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { ChatMessage } from '../../src/ai/llm/chatModel.js';
import { extractiveAnswer, kindOf } from '../helpers/fakeChatModel.js';
import { fakeVector } from '../helpers/fakeEmbedder.js';

/**
 * A stand-in for the Ollama HTTP API (/api/tags, /api/embed, /api/chat) for the browser tests.
 * The backend under test is the real one; only the model behind its Ollama URL is replaced, so
 * the tests run without Ollama and give the same answers every time.
 *
 *  - embeddings are the deterministic bag-of-words vectors of the test helpers;
 *  - the chat model behaves like a careful extractive model: it answers with the first sentence
 *    of source [1] and quotes it, or says "not answerable" when there is no source.
 *
 * It decides nothing about access: whatever the backend puts in the prompt is all it sees.
 */

const TASK_PREFIX = /^search_(document|query): /;

function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
      } catch (err) {
        reject(err instanceof Error ? err : new Error('invalid JSON'));
      }
    });
    request.on('error', reject);
  });
}

export function startFakeOllama(port: number, models: string[]): Promise<Server> {
  const server = createServer((request, response) => {
    const send = (status: number, body: unknown) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };

    void (async () => {
      try {
        if (request.method === 'GET' && request.url === '/api/tags') {
          send(200, { models: models.map((name) => ({ name: `${name}:latest` })) });
        } else if (request.method === 'POST' && request.url === '/api/embed') {
          const body = await readJson(request);
          const inputs = (body.input as string[]).map((text) => text.replace(TASK_PREFIX, ''));
          send(200, { embeddings: inputs.map(fakeVector) });
        } else if (request.method === 'POST' && request.url === '/api/chat') {
          const body = await readJson(request);
          const messages = body.messages as ChatMessage[];
          const reply =
            kindOf(messages) === 'answer'
              ? extractiveAnswer(messages)
              : { query: messages.at(-1)?.content ?? '' };
          send(200, { message: { role: 'assistant', content: JSON.stringify(reply) } });
        } else {
          send(404, { error: 'not found' });
        }
      } catch {
        send(500, { error: 'fake ollama failure' });
      }
    })();
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
