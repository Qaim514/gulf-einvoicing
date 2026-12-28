import type { NestExpressApplication } from '@nestjs/platform-express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { requestContext } from './common/request-context.js';
import type { Config } from './config/config.js';

/** Settings that the real app and the tests share. */
export function setUp(app: NestExpressApplication, config: Config): void {
  app.use((_request: unknown, _response: unknown, next: () => void) =>
    requestContext.run({ apiKeyId: null }, next),
  );
  app.use(helmet());
  app.use(cookieParser());
  app.useBodyParser('json', { limit: '2mb' });
  app.useBodyParser('text', { type: ['text/csv', 'application/xml', 'text/xml'], limit: '10mb' });
  app.enableCors({ origin: config.WEB_URL, credentials: true });
  app.enableShutdownHooks();
}
