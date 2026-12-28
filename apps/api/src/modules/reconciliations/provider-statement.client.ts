import { signMessage, type StatementEntry } from '@gulf/core';
import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import { AppError } from '../../common/errors.js';
import { Config } from '../../config/config.js';

const page = z.object({
  entries: z.array(
    z.object({
      number: z.string(),
      uuid: z.uuid(),
      date: z.iso.date(),
      currency: z.string(),
      tax: z.string(),
      total: z.string(),
    }),
  ),
  /** Where the next page starts, or null on the last page. */
  next: z.number().int().nullable(),
});

/** Asks the UAE provider which invoices of a seller it accepted. */
@Injectable()
export class ProviderStatementClient {
  constructor(private readonly config: Config) {}

  async read(taxNumber: string, from: string, to: string): Promise<StatementEntry[]> {
    const entries: StatementEntry[] = [];
    let after: number | null = 0;
    while (after !== null) {
      const path = `/ae/statement?${new URLSearchParams({ seller: taxNumber, from, to, after: String(after) })}`;
      let answer: z.output<typeof page>;
      try {
        const response = await fetch(this.config.FAKE_PROVIDER_URL + path, {
          headers: { 'x-signature': signMessage(this.config.PROVIDER_SECRET, path) },
          signal: AbortSignal.timeout(this.config.SEND_TIMEOUT_MS),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        answer = page.parse(await response.json());
      } catch (error) {
        throw new AppError(
          502,
          'The provider did not send its list. Nothing was compared. Try again later.',
          {
            reason: String(error),
          },
        );
      }
      for (const entry of answer.entries) entries.push(entry);
      after = answer.next;
    }
    return entries;
  }
}
