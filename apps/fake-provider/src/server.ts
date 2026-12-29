import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';
import {
  decodeQr,
  inspectSaudiXml,
  isSigned,
  localDateTime,
  readCertificate,
  readInvoiceXml,
  signMessage,
} from '@gulf/core';
import { officialRulesFor, OfficialValidator } from '@gulf/validators';
import { z } from 'zod';
import { FakeOdoo } from './odoo.js';
import { FakeShopify } from './shopify.js';
import { FakeSupplier, supplierRequest } from './supplier.js';

const run = promisify(execFile);
const modes = ['accept', 'reject', 'delay', 'silent', 'answer_twice', 'broken'] as const;
const setting = z.object({ mode: z.enum(modes), delayMs: z.number().int().min(0).max(120_000) });
const control = z.object({ ae: setting.partial().optional(), zatca: setting.partial().optional() });
type Setting = z.output<typeof setting>;
type Channel = 'ae' | 'zatca';

interface Problem {
  code: string;
  field: string;
  message: string;
}
interface Received {
  uuid: string;
  channel: Channel;
  /** How many times this same file arrived. */
  copies: number;
  firstAt: string;
  result: 'waiting' | 'accepted' | 'rejected';
  problems: Problem[];
}

/** One line of the list of accepted UAE invoices. The app compares this list with its own. */
interface StatementLine {
  seller: string;
  number: string;
  uuid: string;
  date: string;
  currency: string;
  tax: string;
  total: string;
}
/** Mistakes that a real provider could make, so the comparison has something to find. */
const mistake = z.object({ kind: z.enum(['lose', 'double', 'change']), seller: z.string().optional() });
const PAGE = 1_000;

const documentBody = z.object({ uuid: z.uuid(), xml: z.base64(), callbackUrl: z.url() });
const zatcaBody = z.object({ uuid: z.uuid(), invoice: z.base64(), invoiceHash: z.string() });

export interface FakeProviderOptions {
  secret: string;
  /** The official rule files. Without them only the file's own hash and signature are checked. */
  rulesDir?: string;
  /** Where the app listens, to bring it invoices from suppliers. */
  appUrl?: string;
}

/** Plays the UAE provider, ZATCA, Odoo and Shopify. It keeps everything in memory and sends nothing anywhere else. */
export class FakeProvider {
  readonly settings: Record<Channel, Setting> = {
    ae: { mode: 'accept', delayMs: 5_000 },
    zatca: { mode: 'accept', delayMs: 5_000 },
  };
  readonly received = new Map<string, Received>();
  statement: StatementLine[] = [];
  private readonly inStatement = new Set<string>();
  readonly odoo = new FakeOdoo();
  readonly shopify = new FakeShopify();
  private readonly supplier = new FakeSupplier();
  private readonly validator?: OfficialValidator;
  private readonly hanging = new Set<ServerResponse>();
  /** Certificate requests by their number, for the last step of getting a certificate. */
  private readonly requests = new Map<string, string>();

  constructor(readonly options: FakeProviderOptions) {
    if (options.rulesDir) this.validator = new OfficialValidator(options.rulesDir);
  }

  listen(port: number, host = '127.0.0.1'): Promise<Server> {
    const server = createServer((request, response) => {
      this.handle(request, response).catch((error: unknown) => {
        console.error(error);
        if (!response.headersSent) this.json(response, 400, { message: 'This request cannot be read.' });
      });
    });
    server.on('close', () => this.hanging.forEach((response) => response.destroy()));
    return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
  }

  private json(response: ServerResponse, status: number, body: object): void {
    response.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
  }

  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const parts: Buffer[] = [];
    for await (const part of request) parts.push(part as Buffer);
    const body = Buffer.concat(parts).toString();
    const route = `${request.method} ${request.url?.split('?')[0]}`;
    if (route === 'GET /health') return this.json(response, 200, { ok: true });
    if (route === 'GET /control') return this.json(response, 200, this.state());
    if (route === 'PUT /control') {
      const change = control.parse(JSON.parse(body));
      Object.assign(this.settings.ae, change.ae);
      Object.assign(this.settings.zatca, change.zatca);
      return this.json(response, 200, this.state());
    }
    if (route === 'DELETE /control/received') {
      this.received.clear();
      this.statement = [];
      this.inStatement.clear();
      return this.json(response, 200, this.state());
    }
    if (route === 'POST /control/mistake') {
      const line = this.makeMistake(mistake.parse(JSON.parse(body)));
      return line
        ? this.json(response, 200, { number: line.number })
        : this.json(response, 409, { message: 'The provider has no accepted invoice yet. Send one first.' });
    }
    if (route === 'POST /control/supplier-invoice') return this.sendSupplierInvoice(response, body);
    const system = /^POST \/(odoo|shopify)(\/.+)$/.exec(route);
    if (system) {
      const { headers } = request;
      const answer =
        system[1] === 'odoo'
          ? this.odoo.answer(
              system[2]!,
              { authorization: headers.authorization, database: headers['x-odoo-database'] as string },
              body,
            )
          : await this.shopify.answer(
              system[2]!,
              { token: headers['x-shopify-access-token'] as string, type: headers['content-type'] },
              body,
            );
      return this.json(response, answer.status, answer.body as object);
    }
    if (route === 'GET /ae/statement') return this.giveStatement(request, response);
    if (route === 'POST /ae/invoices') return this.takeUae(request, response, body);
    if (route === 'POST /zatca/invoices/clearance/single')
      return this.takeSaudi(request, response, body, true);
    if (route === 'POST /zatca/invoices/reporting/single')
      return this.takeSaudi(request, response, body, false);
    if (route === 'POST /zatca/compliance')
      return this.giveCertificate(response, JSON.parse(body).csr as string);
    if (route === 'POST /zatca/compliance/invoices') return this.takeSample(response, body);
    if (route === 'POST /zatca/production/csids') {
      const csr = this.requests.get(
        (JSON.parse(body) as { compliance_request_id: string }).compliance_request_id,
      );
      if (!csr) return this.json(response, 400, { message: 'Unknown request.' });
      return this.giveCertificate(response, csr);
    }
    this.json(response, 404, { message: 'There is nothing here.' });
  }

  private state() {
    return { settings: this.settings, received: [...this.received.values()].slice(-50).reverse() };
  }

  private remember(uuid: string, channel: Channel): Received {
    const known = this.received.get(uuid);
    if (known) known.copies += 1;
    const entry = known ?? {
      uuid,
      channel,
      copies: 1,
      firstAt: new Date().toISOString(),
      result: 'waiting',
      problems: [],
    };
    this.received.set(uuid, entry);
    return entry;
  }

  /** Decides once for each file. The same file always gets the same answer. */
  private async decide(
    entry: Received,
    mode: Setting['mode'],
    check: () => Promise<Problem[]>,
  ): Promise<void> {
    if (entry.result !== 'waiting') return;
    const problems = await check();
    if (mode === 'reject')
      problems.push({
        code: 'TEST-REJECT',
        field: 'invoice',
        message: 'The test page told the fake provider to reject this invoice.',
      });
    entry.problems = problems;
    entry.result = problems.length > 0 ? 'rejected' : 'accepted';
  }

  private async officialProblems(country: 'SA' | 'AE', xml: string): Promise<Problem[]> {
    const rules = officialRulesFor(country, localDateTime(country, new Date()).date);
    if (!this.validator || !rules || !this.validator.isReady(rules)) return [];
    const findings = await this.validator.validate(xml, rules);
    return findings
      .filter((finding) => finding.level === 'error')
      .map(({ code, field, message }) => ({ code, field, message }));
  }

  private async takeUae(request: IncomingMessage, response: ServerResponse, raw: string): Promise<void> {
    if (!isSigned(this.options.secret, raw, request.headers['x-signature'] as string | undefined))
      return this.json(response, 401, { message: 'The signature is wrong.' });
    const { mode, delayMs } = this.settings.ae;
    const body = documentBody.parse(JSON.parse(raw));
    if (mode === 'broken') return this.json(response, 500, { message: 'The provider is out of order.' });
    const entry = this.remember(body.uuid, 'ae');
    if (mode === 'silent') return void this.hanging.add(response);
    this.json(response, 202, { received: true });
    if (mode === 'delay') await sleep(delayMs);
    const xml = Buffer.from(body.xml, 'base64').toString();
    const isNew = entry.result === 'waiting';
    await this.decide(entry, mode, () => this.officialProblems('AE', xml));
    if (isNew && entry.result === 'accepted') this.addToStatement(xml);
    const answer = { uuid: entry.uuid, result: entry.result, errors: entry.problems };
    const didArrive = await this.callBack(body.callbackUrl, answer);
    // The second answer even says the opposite. The app must ignore it.
    if (mode === 'answer_twice' && didArrive)
      await this.callBack(body.callbackUrl, {
        ...answer,
        result: entry.result === 'accepted' ? 'rejected' : 'accepted',
      });
  }

  private addToStatement(xml: string): void {
    const { number, uuid, seller, issueDate, currency, tax, total } = readInvoiceXml(xml);
    // Two copies of a file can be decided at the same time.
    if (this.inStatement.has(uuid)) return;
    this.inStatement.add(uuid);
    this.statement.push({
      seller: seller.taxNumber ?? '',
      number,
      uuid,
      date: issueDate,
      currency,
      tax,
      total,
    });
  }

  /** Spoils the newest line of the list. The invoices themselves stay as they are. */
  private makeMistake({ kind, seller }: z.output<typeof mistake>): StatementLine | undefined {
    const index = this.statement.findLastIndex((line) => !seller || line.seller === seller);
    const line = this.statement[index];
    if (!line) return undefined;
    if (kind === 'lose') this.statement.splice(index, 1);
    if (kind === 'double') this.statement.push({ ...line });
    if (kind === 'change') this.statement[index] = { ...line, total: (Number(line.total) + 1).toFixed(2) };
    return line;
  }

  /** In the UAE the provider brings the invoice to the app. In Saudi Arabia the supplier sends the file. */
  private async sendSupplierInvoice(response: ServerResponse, raw: string): Promise<void> {
    const request = supplierRequest.parse(JSON.parse(raw));
    const { number, xml } = await this.supplier.makeInvoice(request);
    if (request.country === 'SA') return this.json(response, 200, { number, xml });
    const url = `${this.options.appUrl ?? 'http://localhost:3000'}/provider-callbacks/ae/received`;
    const didArrive = await this.callBack(url, { xml: Buffer.from(xml).toString('base64') });
    if (didArrive) return this.json(response, 200, { number });
    this.json(response, 502, { message: 'The app did not take the invoice.' });
  }

  private giveStatement(request: IncomingMessage, response: ServerResponse): void {
    if (!isSigned(this.options.secret, request.url!, request.headers['x-signature'] as string | undefined))
      return this.json(response, 401, { message: 'The signature is wrong.' });
    const query = new URL(request.url!, 'http://localhost').searchParams;
    const [from, to, after] = [query.get('from') ?? '', query.get('to') ?? '', Number(query.get('after'))];
    const lines = this.statement.filter(
      (line) => line.seller === query.get('seller') && line.date >= from && line.date <= to,
    );
    const next = after + PAGE;
    this.json(response, 200, {
      entries: lines.slice(after, next).map(({ seller: _, ...line }) => line),
      next: next < lines.length ? next : null,
    });
  }

  /** If the answer does not arrive, the app sends the file again and gets the same answer then. */
  private async callBack(url: string, answer: object): Promise<boolean> {
    const body = JSON.stringify(answer);
    try {
      const response = await fetch(url, {
        method: 'POST',
        signal: AbortSignal.timeout(10_000),
        headers: {
          'content-type': 'application/json',
          'x-signature': signMessage(this.options.secret, body),
        },
        body,
      });
      return response.ok;
    } catch (error) {
      console.warn(`The answer did not arrive. ${String(error)}`);
      return false;
    }
  }

  /** Plays ZATCA's certificate office with a throwaway key. */
  private async giveCertificate(response: ServerResponse, csr: string): Promise<void> {
    const folder = await mkdtemp(join(tmpdir(), 'fake-zatca-'));
    try {
      const at = (name: string): string => join(folder, name);
      await writeFile(at('request.pem'), Buffer.from(csr, 'base64'));
      await run('openssl', [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-days',
        '2',
        '-subj',
        '/CN=FAKE ZATCA',
        '-keyout',
        at('ca.key'),
        '-out',
        at('ca.pem'),
      ]);
      const { stdout } = await run('openssl', [
        'x509',
        '-req',
        '-in',
        at('request.pem'),
        '-CA',
        at('ca.pem'),
        '-CAkey',
        at('ca.key'),
        '-CAcreateserial',
        '-copy_extensions',
        'copy',
        '-days',
        '365',
      ]);
      const requestID = String(Date.now()) + randomBytes(2).readUInt16BE();
      this.requests.set(requestID, csr);
      const body = stdout.replace(/-----[^-]+-----|\s/g, '');
      const binarySecurityToken = Buffer.from(body).toString('base64');
      const secret = randomBytes(24).toString('base64');
      this.json(response, 200, { requestID, binarySecurityToken, secret });
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  private async saudiProblems(body: z.output<typeof zatcaBody>, taxNumber?: string): Promise<Problem[]> {
    const xml = Buffer.from(body.invoice, 'base64').toString();
    const file = inspectSaudiXml(xml);
    const problems = await this.officialProblems('SA', xml);
    const refuse = (code: string, message: string): number =>
      problems.push({ code, field: 'invoice', message });
    if (file.hash !== body.invoiceHash)
      refuse('invalid-invoice-hash', 'The invoice hash does not match the file.');
    if (!file.signatureValid) refuse('invalid-signature', 'The digital stamp is not valid.');
    if (Buffer.from(decodeQr(file.qr ?? '').get(6) ?? []).toString() !== file.hash)
      refuse('invoiceHash_QRCODE_INVALID', 'The QR code belongs to another file.');
    // The real sandbox looks at this for consumer invoices only.
    if (file.isConsumer && !file.propertiesValid)
      refuse('signed-properties-hashing', 'The hash of the signed properties is wrong.');
    const { seller, buyer } = readInvoiceXml(xml);
    if (buyer?.taxNumber && buyer.taxNumber === seller.taxNumber)
      refuse('BR-CUSTOM-VALIDATION-01', 'The seller and the buyer have the same tax number.');
    if (taxNumber && seller.taxNumber !== taxNumber)
      refuse('certificate-permissions', 'The certificate belongs to another tax number.');
    return problems;
  }

  private async takeSample(response: ServerResponse, raw: string): Promise<void> {
    const errorMessages = await this.saudiProblems(zatcaBody.parse(JSON.parse(raw)));
    this.json(response, errorMessages.length > 0 ? 400 : 200, { validationResults: { errorMessages } });
  }

  private async takeSaudi(
    request: IncomingMessage,
    response: ServerResponse,
    raw: string,
    isClearance: boolean,
  ): Promise<void> {
    const { mode, delayMs } = this.settings.zatca;
    const body = zatcaBody.parse(JSON.parse(raw));
    if (mode === 'broken') return this.json(response, 500, { message: 'The service is out of order.' });
    const entry = this.remember(body.uuid, 'zatca');
    if (mode === 'silent') return void this.hanging.add(response);
    const isRepeat = entry.result === 'accepted';
    // The login name is the certificate, in base64 once more. Test units send without a login.
    const login = Buffer.from(
      request.headers.authorization?.slice('Basic '.length) ?? '',
      'base64',
    ).toString();
    const certificate = Buffer.from(login.split(':')[0]!, 'base64').toString();
    const taxNumber = certificate ? readCertificate(certificate).taxNumber : undefined;
    await this.decide(entry, mode, () => this.saudiProblems(body, taxNumber));
    if (mode === 'delay') await sleep(delayMs);
    const isAccepted = entry.result === 'accepted';
    const results = {
      validationResults: {
        infoMessages: [],
        warningMessages: [],
        errorMessages: entry.problems.map(({ code, field, message }) => ({
          type: 'ERROR',
          code,
          category: field,
          message,
          status: 'ERROR',
        })),
        status: isAccepted ? 'PASS' : 'ERROR',
      },
    };
    if (isClearance)
      return this.json(response, isAccepted ? 200 : 400, {
        ...results,
        clearanceStatus: isAccepted ? 'CLEARED' : 'NOT_CLEARED',
        clearedInvoice: isAccepted ? body.invoice : null,
      });
    this.json(response, isRepeat ? 409 : isAccepted ? 200 : 400, {
      ...results,
      reportingStatus: isAccepted ? 'REPORTED' : 'NOT_REPORTED',
    });
  }
}
