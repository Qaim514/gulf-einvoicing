import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { Config } from '../../config/config.js';
import { Database } from '../../database/database.js';

export const QUEUE = 'send';
/** One job drains one Saudi chain in order, or sends one UAE document. */
export type SendJob = { unitId: string } | { documentId: string };

/**
 * Redis only shares out the work. What must be sent is saved in the database, so
 * losing Redis loses nothing: the worker finds the work again.
 */
@Injectable()
export class SendQueue implements OnModuleDestroy {
  private readonly logger = new Logger(SendQueue.name);
  private readonly connection: Redis;
  private readonly queue: Queue<SendJob>;

  constructor(
    config: Config,
    private readonly db: Database,
  ) {
    this.connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false });
    this.connection.on('error', () => undefined); // Reported once per failed job below.
    this.queue = new Queue(QUEUE, { connection: this.connection, prefix: config.QUEUE_PREFIX });
    this.queue.on('error', () => undefined);
  }

  /** The job ID makes sure that a chain is never handled by two jobs. */
  async add(jobs: SendJob[]): Promise<void> {
    if (jobs.length === 0) return;
    // BullMQ waits for a lost connection to come back. A person who sends an invoice must not.
    if (this.connection.status !== 'ready') {
      this.logger.warn(`Redis is not connected. The worker will find ${jobs.length} jobs later.`);
      return;
    }
    try {
      await this.queue.addBulk(
        jobs.map((data) => ({
          name: 'send',
          data,
          opts: {
            jobId: 'unitId' in data ? `chain-${data.unitId}` : `document-${data.documentId}`,
            removeOnComplete: true,
            removeOnFail: true,
          },
        })),
      );
    } catch (error) {
      this.logger.warn(
        `Redis did not take ${jobs.length} jobs. The worker will find them later. ${String(error)}`,
      );
    }
  }

  /** Starts sending at once instead of waiting for the next look in the database. */
  async wake(documentId: string): Promise<void> {
    const document = await this.db
      .selectFrom('documents')
      .select('unitId')
      .where('id', '=', documentId)
      .executeTakeFirstOrThrow();
    await this.add([document.unitId ? { unitId: document.unitId } : { documentId }]);
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue.close().catch(() => undefined);
    this.connection.disconnect();
  }
}
