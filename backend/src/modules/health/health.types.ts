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

export interface LivenessResult {
  status: 'ok';
  service: string;
  version: string;
  uptimeSeconds: number;
  timestamp: string;
}

export interface ReadinessResult {
  status: 'ok' | 'degraded';
  timestamp: string;
  checks: {
    database: DatabaseCheck;
    ollama: OllamaCheck;
  };
}
