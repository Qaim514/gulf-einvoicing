import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const flag = z.enum(['true', 'false']).transform((value) => value === 'true');
const schema = z.object({
  DATABASE_URL: z.url(),
  DATABASE_POOL: z.coerce.number().default(20),
  REDIS_URL: z.url(),
  /** Tests use their own prefix, so they never touch other jobs. */
  QUEUE_PREFIX: z.string().default('gulf'),
  PORT: z.coerce.number().default(3000),
  /** Only this computer can reach the app. In a container it is 0.0.0.0, so nginx can reach it. */
  LISTEN_HOST: z.string().default('127.0.0.1'),
  WEB_URL: z.url().default('http://localhost:5173'),
  SESSION_SECRET: z.string().min(32, 'Make one with: openssl rand -hex 32'),
  PROVIDER_SECRET: z.string().min(32, 'Make one with: openssl rand -hex 32'),
  SECRETS_DIR: z.string().default('./secrets'),
  OFFICIAL_CHECKS: flag.default(true),
  RULES_DIR: z.string().default(fileURLToPath(new URL('../../../../tools/rules', import.meta.url))),
  FAKE_PROVIDER_URL: z.url().default('http://localhost:4000'),
  ZATCA_SANDBOX_URL: z.url().default('https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal'),
  SEND_TIMEOUT_MS: z.coerce.number().default(10_000),
  /** How long to wait for the final answer before a try counts as "no reply". */
  ANSWER_TIMEOUT_MS: z.coerce.number().default(30_000),
  /** The first wait after no reply. Each next wait is twice as long. */
  RETRY_BASE_MS: z.coerce.number().default(5_000),
  RETRY_MAX_MS: z.coerce.number().default(3_600_000),
  /** How often the worker looks in the database for work that is due. */
  SWEEP_MS: z.coerce.number().default(1_000),
  /** After a crash, another worker takes over a job when this time has passed. */
  WORKER_LOCK_MS: z.coerce.number().default(10_000),
  WORKER_CONCURRENCY: z.coerce.number().default(20),
  /** Lets Claude explain codes that the library does not know. It sees no names and no amounts. */
  AI_HELPER: flag.default(false),
  AI_MODEL: z.string().default('claude-opus-5-6'),
  /** Only for tests. */
  AI_URL: z.url().optional(),
  /** Lets webhooks and links reach this computer. Only for development and tests. */
  ALLOW_LOCAL_LINKS: flag.default(false),
  DEADLINE_ALERT_HOURS: z.coerce.number().default(4),
  API_URL: z.url().default('http://localhost:3000'),
  SMTP_URL: z.string().default('smtp://localhost:1025'),
  MAIL_FROM: z.string().default('alerts@example.com'),
  NODE_ENV: z.string().default('development'),
});

/** All settings, checked once at start. A missing setting stops the app with a clear message. */
export abstract class Config {}
export interface Config extends z.output<typeof schema> {}

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): Config {
  const result = schema.safeParse(environment);
  if (!result.success) {
    const problems = result.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
    throw new Error(`Check your .env file:\n${problems.join('\n')}`);
  }
  return result.data;
}
