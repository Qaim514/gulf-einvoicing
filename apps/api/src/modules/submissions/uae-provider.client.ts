import { z } from 'zod';
import { signMessage } from '@gulf/core';
import type { FinalAnswer, Outcome, OutgoingDocument } from './outcome.js';

export const callbackBody = z.object({
  uuid: z.uuid(),
  result: z.enum(['accepted', 'rejected']),
  errors: z
    .array(z.object({ code: z.string(), field: z.string().default('invoice'), message: z.string() }))
    .default([]),
});

export const toAnswer = (body: z.output<typeof callbackBody>, reply: string): FinalAnswer => ({
  result: body.result,
  reply,
  findings: body.errors.map((error) => ({ ...error, level: 'error' as const })),
});

/** The provider takes the file at once and calls back later with the answer. */
export class UaeProviderClient {
  constructor(
    private readonly options: { url: string; callbackUrl: string; secret: string; timeoutMs: number },
  ) {}

  async send(document: OutgoingDocument): Promise<Outcome> {
    const body = JSON.stringify({
      uuid: document.uuid,
      xml: document.xml.toString('base64'),
      callbackUrl: this.options.callbackUrl,
    });
    try {
      const response = await fetch(`${this.options.url}/ae/invoices`, {
        method: 'POST',
        signal: AbortSignal.timeout(this.options.timeoutMs),
        headers: {
          'content-type': 'application/json',
          'x-signature': signMessage(this.options.secret, body),
        },
        body,
      });
      const reply = await response.text();
      if (response.status === 202) return { result: 'waiting' };
      return { result: 'no_reply', httpStatus: response.status, reply };
    } catch (error) {
      return { result: 'no_reply', reply: String(error) };
    }
  }
}
