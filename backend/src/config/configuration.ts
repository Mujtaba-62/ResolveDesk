import * as path from 'path';

export interface AppConfig {
  port: number;
  databaseUrl: string;
  jwt: { accessSecret: string; issuer: string; audience: string; accessTtlSeconds: number; refreshTtlDays: number };
  frontendOrigins: string[];
  cookieSecure: boolean;
  smtp: { host: string; port: number; from: string; enabled: boolean; secure: boolean; user?: string; password?: string };
  uploadDir: string;
  ai: { provider: string; routingThreshold: number; priorityThreshold: number; timeoutMs: number };
  jobs: { enabled: boolean; escalationLevel2Minutes: number };
  appUrl: string;
  googleClientId: string | null;
  swagger: boolean;
  production: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const secret = env.JWT_ACCESS_SECRET ?? '';
  if (env.NODE_ENV === 'production' && secret.length < 32) {
    throw new Error('JWT_ACCESS_SECRET must be at least 32 characters in production');
  }
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: env.DATABASE_URL ?? 'postgresql://resolvedesk:local_dev_only@localhost:5432/resolvedesk',
    jwt: {
      accessSecret: secret || 'dev-only-insecure-secret-change-me-please-0123456789',
      issuer: env.JWT_ISSUER ?? 'resolvedesk',
      audience: env.JWT_AUDIENCE ?? 'resolvedesk-web',
      accessTtlSeconds: Number(env.JWT_ACCESS_TTL_SECONDS ?? 900),
      refreshTtlDays: Number(env.REFRESH_TTL_DAYS ?? 7),
    },
    frontendOrigins: (env.FRONTEND_ORIGIN ?? 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean),
    cookieSecure: env.COOKIE_SECURE ? env.COOKIE_SECURE === 'true' : env.NODE_ENV === 'production',
    smtp: {
      host: env.SMTP_HOST ?? 'localhost',
      port: Number(env.SMTP_PORT ?? 1025),
      from: env.SMTP_FROM ?? 'notifications@resolvedesk.test',
      enabled: env.SMTP_ENABLED !== 'false',
      // true = implicit TLS (port 465). Defaults to true only for port 465; 587 upgrades with STARTTLS.
      secure: env.SMTP_SECURE ? env.SMTP_SECURE === 'true' : Number(env.SMTP_PORT ?? 1025) === 465,
      user: env.SMTP_USER || undefined,
      password: env.SMTP_PASSWORD || undefined,
    },
    uploadDir: path.resolve(env.UPLOAD_DIR ?? './private-uploads'),
    ai: {
      provider: env.AI_PROVIDER ?? 'local',
      routingThreshold: Number(env.AI_ROUTING_THRESHOLD ?? 0.8),
      priorityThreshold: Number(env.AI_PRIORITY_THRESHOLD ?? 0.7),
      timeoutMs: Number(env.AI_TIMEOUT_MS ?? 2000),
    },
    jobs: { enabled: env.JOBS_ENABLED !== 'false', escalationLevel2Minutes: Number(env.ESCALATION_L2_MINUTES ?? 120) },
    appUrl: env.APP_URL ?? 'http://localhost:5173',
    googleClientId: env.GOOGLE_CLIENT_ID?.trim() || null,
    // API docs: on by default in development, off in production unless SWAGGER=true.
    swagger: env.SWAGGER ? env.SWAGGER === 'true' : env.NODE_ENV !== 'production',
    production: env.NODE_ENV === 'production',
  };
}

export const APP_CONFIG = Symbol('APP_CONFIG');
