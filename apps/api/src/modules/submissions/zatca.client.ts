import type { AuthorityFinding, Outcome, OutgoingDocument } from './outcome.js';

export interface ZatcaLogin {
  user: string;
  password: string;
}
interface ZatcaMessage {
  type?: string;
  code?: string;
  category?: string;
  message?: string;
}

/** Trouble on the line or with the login. The file itself was not judged. */
const TRY_AGAIN = new Set([401, 403, 404, 408, 425, 429]);

function readFindings(body: any): AuthorityFinding[] {
  const read = (list: ZatcaMessage[] | undefined, level: 'error' | 'warning') =>
    (Array.isArray(list) ? list : []).map((item) => ({
      code: item.code ?? 'unknown',
      level,
      field: item.category ?? 'invoice',
      message: item.message ?? 'ZATCA gave no explanation.',
    }));
  const results = body?.validationResults;
  return [...read(results?.errorMessages, 'error'), ...read(results?.warningMessages, 'warning')];
}

/** The file that ZATCA stamped and sent back, when the reply has one. */
export function clearedXmlOf(reply: string | null): Buffer | null {
  try {
    const { clearedInvoice } = JSON.parse(reply ?? '{}') as { clearedInvoice?: string };
    return clearedInvoice ? Buffer.from(clearedInvoice, 'base64') : null;
  } catch {
    return null;
  }
}

/** Talks to ZATCA's API. The fake one uses the same paths, so this code runs unchanged against both. */
export class ZatcaClient {
  constructor(
    private readonly baseUrl: string,
    private readonly timeoutMs: number,
    private readonly login?: ZatcaLogin,
  ) {}

  async post(path: string, body: object, headers: Record<string, string> = {}) {
    const login = this.login && Buffer.from(`${this.login.user}:${this.login.password}`).toString('base64');
    const response = await fetch(`${this.baseUrl}${path}`, {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(this.timeoutMs),
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        'accept-language': 'en',
        'accept-version': 'V2',
        ...(login ? { authorization: `Basic ${login}` } : {}),
        ...headers,
      },
      body: JSON.stringify(body),
    });
    const reply = await response.text();
    let json: any = null;
    try {
      json = JSON.parse(reply);
    } catch {
      // Some errors come back as plain text.
    }
    return { status: response.status, reply, json };
  }

  async send(document: OutgoingDocument): Promise<Outcome> {
    const isClearance = document.channel === 'sa_clearance';
    const body = {
      invoiceHash: document.hash,
      uuid: document.uuid,
      invoice: document.xml.toString('base64'),
    };
    let answer: Awaited<ReturnType<ZatcaClient['post']>>;
    try {
      answer = await this.post(
        isClearance ? '/invoices/clearance/single' : '/invoices/reporting/single',
        body,
        {
          'clearance-status': isClearance ? '1' : '0',
        },
      );
    } catch (error) {
      return { result: 'no_reply', reply: String(error) };
    }
    const { status: httpStatus, reply, json } = answer;
    const findings = readFindings(json);
    if (httpStatus === 200) return { result: 'accepted', httpStatus, reply, findings };
    if (httpStatus === 202) return { result: 'accepted_with_warnings', httpStatus, reply, findings };
    // ZATCA already has this exact file, so an earlier try did arrive.
    if (httpStatus === 208 || httpStatus === 409) return { result: 'accepted', httpStatus, reply, findings };
    if (httpStatus === 303) return { result: 'no_reply', httpStatus, reply, useChannel: 'sa_reporting' };
    if (httpStatus >= 500 || TRY_AGAIN.has(httpStatus)) return { result: 'no_reply', httpStatus, reply };
    if (!findings.some((finding) => finding.level === 'error'))
      findings.push({
        code: `HTTP-${httpStatus}`,
        level: 'error',
        field: 'invoice',
        message: reply.slice(0, 500) || 'ZATCA refused the file.',
      });
    return { result: 'rejected', httpStatus, reply, findings };
  }
}
