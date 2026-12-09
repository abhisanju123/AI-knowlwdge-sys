import 'vitest';

declare module 'vitest' {
  export interface ProvidedContext {
    /** Connection string of the dedicated *_test database (set by globalSetup). */
    testDatabaseUrl: string;
  }
}
