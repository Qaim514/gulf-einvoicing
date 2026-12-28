import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';
import { startWorker } from './modules/submissions/worker-loop.js';

const app = await NestFactory.createApplicationContext(AppModule.with(loadConfig()));
const worker = startWorker(app);
console.log('The worker is ready.');
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    void worker
      .stop()
      .then(() => app.close())
      .then(() => process.exit(0));
  });
