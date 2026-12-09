export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface CompleteOptions {
  /**
   * A JSON Schema the model's reply must follow. The model is constrained to it, but the
   * reply is still untrusted text and must be parsed and validated by the caller.
   */
  jsonSchema?: Record<string, unknown>;
}

/** Generates text. Production uses Ollama; tests inject a scripted fake. */
export interface ChatModel {
  /** Model identifier (for logging and audit). */
  readonly model: string;
  /** Returns the model's reply text. Throws ChatError if the model cannot be used. */
  complete(messages: ChatMessage[], options?: CompleteOptions): Promise<string>;
}

/** The language model is unreachable, too slow, or returned an error response. */
export class ChatError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'ChatError';
  }
}
