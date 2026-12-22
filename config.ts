try {
  process.loadEnvFile?.();
} catch {
  // .env file is optional
}

export const AI_CONFIG = {
  ollamaBaseUrl: (process.env.OLLAMA_HOST || 'http://localhost:11434').replace(/\/+$/, ''),
  chatModel: process.env.OLLAMA_CHAT_MODEL || 'qwen3:4b-instruct',
  embedModel: process.env.OLLAMA_EMBED_MODEL || 'bge-m3',
  timeoutMs: Number(process.env.OLLAMA_TIMEOUT_MS || 90_000),
} as const;

export const DB_CONFIG = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || '',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'hos',
  dateStrings: true,
  connectTimeout: 10_000,
} as const;

export const SECURITY_CONFIG = {
  apiAccessKey: process.env.API_ACCESS_KEY || '',
  maskPdpa: process.env.MASK_PDPA === 'true',
} as const;
