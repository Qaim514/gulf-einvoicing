import type { INestApplicationContext } from '@nestjs/common';
import { Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { Config } from '../../config/config.js';
import { AlertsService } from '../alerts/alerts.service.js';
import { ReplaysService } from '../rules/replays.service.js';
import { QUEUE, type SendJob } from './send-queue.js';
import { SenderService } from './sender.service.js';

/** Runs jobs from Redis and looks in the database for work that Redis does not know about. */
export function startWorker(app: INestApplicationContext): { stop: () => Promise<void> } {
  const config = app.get(Config);
  const sender = app.get(SenderService);
  const alerts = app.get(AlertsService);
  const replays = app.get(ReplaysService);
  let isStopping = false;
  const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });
  connection.on('error', (error) => console.warn(`Redis: ${error.message}`));
  const worker = new Worker<SendJob>(QUEUE, (job) => sender.run(job.data, () => isStopping), {
    connection,
    prefix: config.QUEUE_PREFIX,
    concurrency: config.WORKER_CONCURRENCY,
    // A short lock is safe here, because the database decides who may send a file.
    lockDuration: config.WORKER_LOCK_MS,
    stalledInterval: config.WORKER_LOCK_MS / 2,
  });
  worker.on('error', (error) => console.warn(`Queue: ${error.message}`));
  worker.on('failed', (_, error) => console.error('A job failed and will run again.', error));

  let current: Promise<void> | null = null;
  const look = async (): Promise<void> => {
    try {
      await sender.sweep();
      await alerts.run();
    } catch (error) {
      console.error('Looking for work failed. Trying again soon.', error);
    }
  };
  // Replays are long, so they have their own turn and never hold up the sending.
  let replaying: Promise<void> | null = null;
  const timer = setInterval(() => {
    current ??= look().finally(() => (current = null));
    replaying ??= replays
      .work(() => isStopping)
      .catch((error) => console.error('A replay stopped. It goes on soon.', error))
      .finally(() => (replaying = null));
  }, config.SWEEP_MS);
  return {
    /** Finishes the files that are on their way, then stops. */
    async stop() {
      isStopping = true;
      clearInterval(timer);
      await Promise.all([current, replaying]);
      await worker.close();
      connection.disconnect();
    },
  };
}
