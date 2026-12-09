export type CheckStatus = 'up' | 'down';

export interface ModelCheck {
  name: string;
  installed: boolean;
}

export interface DatabaseCheck {
  status: CheckStatus;
  latencyMs: number | null;
  pgvectorInstalled: boolean | null;
}

export interface OllamaCheck {
  status: CheckStatus;
  latencyMs: number | null;
  chatModel: ModelCheck | null;
  embeddingModel: ModelCheck | null;
}

/** Response of GET /health/ready (contract defined by the backend health module). */
export interface ReadinessResponse {
  status: 'ok' | 'degraded';
  timestamp: string;
  checks: {
    database: DatabaseCheck;
    ollama: OllamaCheck;
  };
}
