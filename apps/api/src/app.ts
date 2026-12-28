import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import type { Config } from './config/config.js';

/** Settings that the real app and the tests share. */
export function setUp(app: NestExpressApplication, config: Config): void {
  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '2mb' });
  app.useBodyParser('text', { type: ['text/csv', 'application/xml', 'text/xml'], limit: '10mb' });
  app.enableCors({ origin: config.WEB_URL, credentials: true });
  app.enableShutdownHooks();
}
