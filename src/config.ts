import { z } from 'zod';

/**
 * All configuration comes from environment variables and is validated once at boot.
 * A missing secret should crash the process on startup, not on the first webhook.
 */
const schema = z.object({
  PORT: z.coerce.number().default(3000),
  DRIVER: z.enum(['memory', 'production']).default('memory'),
  DATABASE_URL: z.string().optional(),
  REDIS_URL: z.string().default('redis://localhost:6379'),

  STRIPE_WEBHOOK_SECRET: z.string().min(1),
  SIGNATURE_TOLERANCE_SECONDS: z.coerce.number().default(300),

  HUBSPOT_BASE_URL: z.string().url().default('https://api.hubapi.com'),
  HUBSPOT_TOKEN: z.string().default(''),

  JWT_SECRET: z.string().min(16),
  ADMIN_CLIENT_ID: z.string().min(1),
  ADMIN_CLIENT_SECRET: z.string().min(12),

  MAX_ATTEMPTS: z.coerce.number().int().min(1).default(5),
});

export type AppConfig = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((i) => i.path.join('.')).join(', ');
    throw new Error(`Invalid configuration: ${fields}`);
  }
  if (parsed.data.DRIVER === 'production' && !parsed.data.DATABASE_URL) {
    throw new Error('Invalid configuration: DATABASE_URL is required when DRIVER=production');
  }
  return parsed.data;
}

export const CONFIG = Symbol('CONFIG');
