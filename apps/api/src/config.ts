import { z } from 'zod';
import { parseTrustProxy, type TrustProxySetting } from './security/client-ip.js';

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DB_POOL_MAX: z.coerce.number().int().min(2).max(100).default(15),
  APP_ENCRYPTION_KEY: z
    .string()
    .min(32, 'APP_ENCRYPTION_KEY must be at least 32 chars (64 hex or 32-byte base64)'),
  APP_ENCRYPTION_KEY_ID: z.string().min(1).max(32).default('v1'),
  APP_ENCRYPTION_PREVIOUS_KEYS: z.string().optional(),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters'),
  APP_BASE_URL: z.url().default('http://localhost:8080'),
  BOOTSTRAP_ADMIN_EMAIL: z.email().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(8).optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('production'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DEFAULT_CONNECTOR_MODE: z.enum(['mock', 'live']).default('mock'),
  SERVE_STATIC: z.string().optional(),
  TRUST_PROXY: z.string().optional(),
  SESSION_IDLE_TIMEOUT_MINUTES: z.coerce.number().int().min(0).default(480),
  BACKUP_BLOB_CONTAINER_URL: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z
      .string()
      .url()
      .refine((v) => v.startsWith('https://'), 'BACKUP_BLOB_CONTAINER_URL must use https')
      .optional(),
  ),
  WEBSITE_SITE_NAME: z.string().optional(), // set by Azure App Service
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    const parsed = EnvSchema.safeParse(process.env);
    if (!parsed.success) {
      const details = parsed.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ');
      throw new Error(`Invalid environment configuration: ${details}`);
    }
    cachedEnv = parsed.data;
  }
  return cachedEnv;
}

export function getTrustProxy(): TrustProxySetting {
  const env = getEnv();
  return parseTrustProxy(env.TRUST_PROXY, Boolean(env.WEBSITE_SITE_NAME));
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
