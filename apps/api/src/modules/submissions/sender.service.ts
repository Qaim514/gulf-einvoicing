import { Injectable, Logger } from '@nestjs/common';
import { sql } from 'kysely';
import { Config } from '../../config/config.js';
import { Database } from '../../database/database.js';
import { Connections } from './connections.js';
import { SendQueue, type SendJob } from './send-queue.js';
import { TrackerService } from './tracker.service.js';

/** The worker's job: take one try, send its file, save the answer. */
@Injectable()
export class SenderService {
  private readonly logger = new Logger(SenderService.name);

  constructor(
    private readonly config: Config,
    private readonly db: Database,
    private readonly connections: Connections,
    private readonly tracker: TrackerService,
    private readonly queue: SendQueue,
  ) {}

  /** Sends everything that is due. A Saudi chain stops at the first file that must wait. */
  async run(job: SendJob, shouldStop: () => boolean = () => false): Promise<number> {
    let sent = 0;
    while (!shouldStop() && (await this.sendNext(job))) sent += 1;
    return sent;
  }

  private async sendNext(job: SendJob): Promise<boolean> {
    let next = this.db
      .selectFrom('submissions')
      .select(['id', 'result', 'sendAfter', sql<boolean>`send_after <= now()`.as('isDue')])
      .where('result', 'in', ['queued', 'sending'])
      .limit(1);
    next =
      'unitId' in job
        ? next.where('unitId', '=', job.unitId).orderBy('counter')
        : next.where('documentId', '=', job.documentId);
    const first = await next.executeTakeFirst();
    if (!first || first.result === 'sending' || !first.isDue) return false;

    // Only one worker can turn "queued" into "sending", so a try is never sent by two.
    const claimed = await this.db
      .updateTable('submissions')
      .set({ result: 'sending', sentAt: sql<Date>`now()` })
      .where('id', '=', first.id)
      .where('result', '=', 'queued')
      .returning(['id', 'documentId', 'channel', 'unitId'])
      .executeTakeFirst();
    if (!claimed) return true;

    const document = await this.db
      .selectFrom('documents')
      .select(['uuid', 'hash', 'xml'])
      .where('id', '=', claimed.documentId)
      .executeTakeFirstOrThrow();
    const unit = claimed.unitId
      ? await this.db
          .selectFrom('units')
          .select(['mode', 'certificateRef'])
          .where('id', '=', claimed.unitId)
          .executeTakeFirstOrThrow()
      : null;
    const outcome = await this.connections.send({ ...document, channel: claimed.channel }, unit);
    if (outcome.result === 'waiting') return false;
    if (outcome.result === 'no_reply') await this.tracker.noReply(claimed.id, outcome);
    else await this.tracker.answer(claimed.documentId, outcome);
    return true;
  }

  /** Finds work that is due and tries that a stopped worker left behind. */
  async sweep(): Promise<void> {
    const stuck = await this.db
      .selectFrom('submissions')
      .select('id')
      .where('result', '=', 'sending')
      .where('sentAt', '<', sql<Date>`now() - ${this.config.ANSWER_TIMEOUT_MS} * interval '1 millisecond'`)
      .limit(1000)
      .execute();
    for (const { id } of stuck)
      await this.tracker.noReply(id, { result: 'no_reply', reply: 'No answer in time.' });
    if (stuck.length > 0)
      this.logger.warn(`${stuck.length} tries had no answer in time. The same files go again.`);

    const chains = await sql<{ unitId: string }>`
      select u.id as unit_id from units u
      cross join lateral (
        select result, send_after from submissions
        where unit_id = u.id and result in ('queued', 'sending')
        order by counter limit 1
      ) s
      where s.result = 'queued' and s.send_after <= now()`.execute(this.db);
    const singles = await this.db
      .selectFrom('submissions')
      .select('documentId')
      .where('result', '=', 'queued')
      .where('unitId', 'is', null)
      .where('sendAfter', '<=', sql<Date>`now()`)
      .orderBy('sendAfter')
      .limit(1000)
      .execute();
    await this.queue.add([...chains.rows, ...singles]);
  }
}
