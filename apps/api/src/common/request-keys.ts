import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Trx } from '../database/database.js';
import { AppError } from './errors.js';

/**
 * Runs a job once for each request key. The key is saved in the same transaction as
 * the job, so a second request waits for the first one and then gets its answer.
 */
@Injectable()
export class RequestKeys {
  async once<T extends object>(
    trx: Trx,
    request: { companyId: string; action: string; key: string | undefined; content: unknown },
    job: () => Promise<T>,
  ): Promise<T> {
    if (!request.key) return job();
    if (request.key.length > 200) throw new AppError(400, 'The Idempotency-Key header is too long.');
    const id = { companyId: request.companyId, action: request.action, requestKey: request.key };
    const requestSha256 = createHash('sha256')
      .update(JSON.stringify(request.content ?? null))
      .digest();
    const added = await trx
      .insertInto('requestKeys')
      .values({ ...id, requestSha256 })
      .onConflict((conflict) => conflict.doNothing())
      .returning('requestKey')
      .executeTakeFirst();
    const mine = <Q extends { where: (...parts: any[]) => Q }>(query: Q): Q =>
      query
        .where('companyId', '=', id.companyId)
        .where('action', '=', id.action)
        .where('requestKey', '=', id.requestKey);
    if (!added) {
      const saved = await mine(
        trx.selectFrom('requestKeys').select(['requestSha256', 'responseBody']),
      ).executeTakeFirstOrThrow();
      if (!saved.requestSha256.equals(requestSha256))
        throw new AppError(422, 'This Idempotency-Key was already used for a different request.');
      return saved.responseBody as T;
    }
    const answer = await job();
    const responseBody = JSON.stringify(answer);
    await mine(trx.updateTable('requestKeys').set({ responseStatus: 200, responseBody })).execute();
    return JSON.parse(responseBody) as T;
  }
}
