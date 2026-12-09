// Runs before every test file. Provides a safe, fake configuration (no real credentials).
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.DATABASE_URL = 'postgresql://test_user:test_password@localhost:5432/test_db';
process.env.OLLAMA_BASE_URL = 'http://localhost:11434';
process.env.CORS_ORIGINS = 'http://localhost:5173';
process.env.API_KEY_PEPPER = 'unit-test-pepper-not-a-secret-0123456789abcdef';
// Rate limits high enough to never interfere with other tests; the rate limiting tests build
// the app with their own small limits.
process.env.RATE_LIMIT_IP_MAX = '1000000';
process.env.RATE_LIMIT_KEY_MAX = '1000000';
process.env.RATE_LIMIT_ASK_MAX = '1000000';
process.env.RATE_LIMIT_UPLOAD_MAX = '1000000';
// Small upload limit so the size-limit tests need only a small buffer.
process.env.INGEST_MAX_FILE_BYTES = '262144';
