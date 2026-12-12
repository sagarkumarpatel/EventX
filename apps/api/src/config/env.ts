import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:3000'),
  DATABASE_URL: z
    .string()
    .min(1, 'DATABASE_URL is required')
    .refine((val) => val.startsWith('postgres://') || val.startsWith('postgresql://'), {
      message: 'DATABASE_URL must be a valid PostgreSQL connection string',
    }),
  REDIS_URL: z
    .string()
    .min(1, 'REDIS_URL is required')
    .refine((val) => val.startsWith('redis://') || val.startsWith('rediss://'), {
      message: 'REDIS_URL must be a valid Redis connection string',
    }),
  RABBITMQ_URL: z
    .string()
    .min(1, 'RABBITMQ_URL is required')
    .refine((val) => val.startsWith('amqp://') || val.startsWith('amqps://'), {
      message: 'RABBITMQ_URL must be a valid AMQP connection string',
    }),
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'JWT_ACCESS_SECRET must be at least 32 characters for HMAC security'),
  JWT_ACCESS_TTL: z.string().min(2).default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(90).default(7),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(14).default(12),
  RESERVATION_HOLD_TTL_SECONDS: z.coerce.number().int().min(30).max(3600).default(600),
  HOLD_EXPIRY_SWEEP_INTERVAL_MS: z.coerce.number().int().min(1000).max(300_000).default(15_000),
  PAYMENT_PROVIDER: z.enum(['sandbox', 'stripe']).default('sandbox'),
  PAYMENT_WEBHOOK_SECRET: z
    .string()
    .min(32, 'PAYMENT_WEBHOOK_SECRET must be at least 32 characters for HMAC verification')
    .default('eventx-sandbox-webhook-secret-change-in-production-32chars'),
  PAYMENT_WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().min(30).max(3600).default(300),
  OUTBOX_POLL_INTERVAL_MS: z.coerce.number().int().min(200).max(60_000).default(2_000),
  NOTIFICATION_MAX_RETRIES: z.coerce.number().int().min(1).max(10).default(3),
  NOTIFICATION_RETRY_DELAY_MS: z.coerce.number().int().min(100).max(300_000).default(5_000),
  EVENT_CACHE_TTL_SECONDS: z.coerce.number().int().min(5).max(3600).default(120),
  EVENT_LIST_CACHE_TTL_SECONDS: z.coerce.number().int().min(5).max(1800).default(60),
  POPULAR_EVENTS_CACHE_TTL_SECONDS: z.coerce.number().int().min(5).max(3600).default(180),
  ANALYTICS_CACHE_TTL_SECONDS: z.coerce.number().int().min(5).max(300).default(30),
  INSTANCE_ID: z.string().trim().min(1).default(os.hostname()),
  TRUST_PROXY: z.coerce.number().int().min(0).max(10).default(1),
  DB_CONNECTION_LIMIT: z.coerce.number().int().min(1).max(100).default(15),
  DB_POOL_TIMEOUT_SECONDS: z.coerce.number().int().min(1).max(60).default(10),
  EXTERNAL_CALL_TIMEOUT_MS: z.coerce.number().int().min(200).max(60_000).default(5_000),
  CIRCUIT_BREAKER_FAILURE_THRESHOLD: z.coerce.number().int().min(1).max(50).default(5),
  CIRCUIT_BREAKER_RESET_MS: z.coerce.number().int().min(500).max(300_000).default(30_000),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100_000).optional(),
  API_WRITE_RATE_LIMIT_MAX: z.coerce.number().int().min(1).max(100_000).optional(),
  CLOUDINARY_CLOUD_NAME: z.string().trim().optional(),
  CLOUDINARY_API_KEY: z.string().trim().optional(),
  CLOUDINARY_API_SECRET: z.string().trim().optional(),
  CLOUDINARY_UPLOAD_FOLDER: z.string().trim().optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

function loadRootEnvFile(): void {
  const candidates = [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../../../../.env'),
  ];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      dotenv.config({ path: candidate });
      return;
    }
  }
}

export function parseEnv(rawEnv: Record<string, string | undefined>): AppEnv {
  const parsed = envSchema.safeParse(rawEnv);

  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }

  return parsed.data;
}

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) {
    return cachedEnv;
  }

  if (process.env.NODE_ENV !== 'test') {
    loadRootEnvFile();
  }

  cachedEnv = parseEnv(process.env);
  return cachedEnv;
}
