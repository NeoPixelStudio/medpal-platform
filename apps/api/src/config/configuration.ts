import { z } from 'zod';

/**
 * Esquema de variables de entorno.
 * Falla al arrancar si falta algo crítico: es mejor no levantar que levantar a medias.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().max(65535).default(4000),
  API_PUBLIC_URL: z.string().url().default('http://localhost:4000'),
  CORS_ORIGINS: z
    .string()
    .default(
      'http://localhost:8100,http://localhost:4200,capacitor://localhost,ionic://localhost,http://localhost',
    ),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug', 'verbose']).default('info'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL es obligatorio'),
  REDIS_URL: z.string().optional(),

  JWT_ACCESS_SECRET: z.string().min(16, 'JWT_ACCESS_SECRET debe tener al menos 16 caracteres'),
  JWT_REFRESH_SECRET: z.string().min(16, 'JWT_REFRESH_SECRET debe tener al menos 16 caracteres'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  JWT_REFRESH_TTL: z.string().default('30d'),
  AUTH_ACTIVATION_TTL: z.string().default('48h'),

  DEFAULT_TENANT_SLUG: z.string().default('medpal'),

  ENABLE_INPROCESS_JOBS: z.string().optional(),
  PAYPHONE_BASE_URL: z.string().optional(),
  PAYPHONE_WEBHOOK_SECRET: z.string().optional(),
});

export type AppEnv = z.infer<typeof envSchema>;

const INSECURE_SECRET = /change-me|please-change|dev-(access|refresh)-secret/i;

export function readEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  const parsed = envSchema.safeParse(raw);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join(' | ');
    throw new Error(`Configuración de entorno inválida → ${details}`);
  }

  const env = parsed.data;

  if (env.NODE_ENV === 'production') {
    const secrets: Array<[string, string]> = [
      ['JWT_ACCESS_SECRET', env.JWT_ACCESS_SECRET],
      ['JWT_REFRESH_SECRET', env.JWT_REFRESH_SECRET],
    ];
    for (const [name, value] of secrets) {
      if (INSECURE_SECRET.test(value) || value.length < 32) {
        throw new Error(
          `${name} debe ser un secreto real de al menos 32 caracteres fuera de desarrollo`,
        );
      }
    }
    if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
      throw new Error('JWT_ACCESS_SECRET y JWT_REFRESH_SECRET no pueden ser iguales');
    }
  }

  if (env.JWT_ACCESS_SECRET === env.JWT_REFRESH_SECRET) {
    throw new Error('JWT_ACCESS_SECRET y JWT_REFRESH_SECRET no pueden ser iguales');
  }

  return env;
}

/** Configuración tipada que carga @nestjs/config. */
export default function configuration() {
  const env = readEnv();

  return {
    nodeEnv: env.NODE_ENV,
    isProduction: env.NODE_ENV === 'production',
    port: env.PORT,
    publicUrl: env.API_PUBLIC_URL,
    logLevel: env.LOG_LEVEL,
    corsOrigins: env.CORS_ORIGINS.split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL ?? null,
    jwt: {
      accessSecret: env.JWT_ACCESS_SECRET,
      accessTtl: env.JWT_ACCESS_TTL,
      refreshSecret: env.JWT_REFRESH_SECRET,
      refreshTtl: env.JWT_REFRESH_TTL,
    },
    auth: {
      activationTtl: env.AUTH_ACTIVATION_TTL,
    },
    tenant: {
      defaultSlug: env.DEFAULT_TENANT_SLUG,
    },
    jobs: {
      enabled: env.ENABLE_INPROCESS_JOBS === 'true',
    },
    payments: {
      providerBaseUrl: env.PAYPHONE_BASE_URL ?? null,
      webhookSecret: env.PAYPHONE_WEBHOOK_SECRET ?? null,
    },
  };
}
