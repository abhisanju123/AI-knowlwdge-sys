import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';

vi.mock('../../src/db/healthCheck.js', () => ({ checkDatabase: vi.fn() }));
vi.mock('../../src/ai/ollama/healthCheck.js', () => ({ checkOllama: vi.fn() }));

const { checkDatabase } = await import('../../src/db/healthCheck.js');
const { checkOllama } = await import('../../src/ai/ollama/healthCheck.js');

const upDatabase = { status: 'up', latencyMs: 3, pgvectorInstalled: true } as const;
const upOllama = {
  status: 'up',
  latencyMs: 5,
  chatModel: { name: 'llama3.2', installed: true },
  embeddingModel: { name: 'nomic-embed-text', installed: true },
} as const;

describe('health API', () => {
  const app = createApp();

  beforeEach(() => {
    vi.mocked(checkDatabase).mockReset();
    vi.mocked(checkOllama).mockReset();
  });

  it('GET /api/v1/health returns liveness without touching dependencies', async () => {
    const res = await request(app).get('/api/v1/health');

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', service: expect.any(String) });
    expect(checkDatabase).not.toHaveBeenCalled();
    expect(checkOllama).not.toHaveBeenCalled();
  });

  it('GET /api/v1/health/ready returns 200 when every dependency is up', async () => {
    vi.mocked(checkDatabase).mockResolvedValue(upDatabase);
    vi.mocked(checkOllama).mockResolvedValue(upOllama);

    const res = await request(app).get('/api/v1/health/ready');

    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.checks.database.pgvectorInstalled).toBe(true);
  });

  it('GET /api/v1/health/ready returns 503 when a dependency is down', async () => {
    vi.mocked(checkDatabase).mockResolvedValue({
      status: 'down',
      latencyMs: null,
      pgvectorInstalled: null,
    });
    vi.mocked(checkOllama).mockResolvedValue(upOllama);

    const res = await request(app).get('/api/v1/health/ready');

    expect(res.status).toBe(503);
    expect(res.body.status).toBe('degraded');
    expect(res.body.checks.database.status).toBe('down');
    expect(res.body.checks.ollama.status).toBe('up');
  });
});
