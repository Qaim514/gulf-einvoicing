import { createHash, createPublicKey, createVerify, randomBytes, randomInt } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import type { Paired, pairInput, ShopCertificate, shopDeviceInput, ShopState } from '@gulf/contracts';
import { readCertificate, toBase64 } from '@gulf/core';
import { type Selectable, sql } from 'kysely';
import type { z } from 'zod';
import { AppError, conflict, notFound } from '../../common/errors.js';
import type { Session } from '../../common/session.js';
import { Database } from '../../database/database.js';
import type { ShopDevices } from '../../database/types.js';
import { AuditService } from '../audit/audit.service.js';
import { BranchesService } from '../companies/branches.service.js';
import { sellerOf } from '../invoices/invoice-reader.js';
import { createCertificateFor } from '../units/keys.js';

/** A connected shop computer. */
export type Device = Selectable<ShopDevices> & { unitId: string; certificate: string };

/** Without letters and digits that look the same. Ten of them cannot be guessed in 15 minutes. */
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_MINUTES = 15;
/** The fixed bytes before a public key on the curve secp256k1, from RFC 5480. */
const KEY_START = Buffer.from('3056301006072a8648ce3d020106052b8104000a034200', 'hex');

const hash = (value: string): Buffer => createHash('sha256').update(value).digest();

/** Shop computers sell without internet. Each has its own key, numbers and chain. */
@Injectable()
export class ShopDevicesService {
  constructor(
    private readonly db: Database,
    private readonly branches: BranchesService,
    private readonly audit: AuditService,
  ) {}

  list(session: Session) {
    return this.db
      .selectFrom('shopDevices')
      .innerJoin('branches', 'branches.id', 'shopDevices.branchId')
      .leftJoin('units', 'units.id', 'shopDevices.unitId')
      .select(['shopDevices.id', 'shopDevices.name', 'shopDevices.numberPrefix', 'shopDevices.problem'])
      .select(['shopDevices.lastSeenAt', 'shopDevices.stoppedAt', 'shopDevices.codeExpiresAt'])
      .select(['branches.name as branchName', 'units.lastCounter'])
      .select(sql<boolean>`unit_id is not null`.as('isConnected'))
      .where('shopDevices.companyId', '=', session.companyId)
      .orderBy('shopDevices.createdAt')
      .execute();
  }

  /** The answer holds the code to type on the shop computer. */
  add(session: Session, input: z.output<typeof shopDeviceInput>) {
    if (session.country !== 'SA')
      throw conflict('Only a Saudi company can sell offline. A UAE invoice always goes through a provider.');
    const code = Array.from({ length: 10 }, () => LETTERS[randomInt(LETTERS.length)]).join('');
    return this.db.transaction().execute(async (trx) => {
      const branchId = await this.branches.choose(trx, session, input.branchId);
      const branch = await trx
        .selectFrom('branches')
        .select(['code', 'isMain'])
        .where('id', '=', branchId)
        .executeTakeFirstOrThrow();
      // One at a time, so two new computers cannot get the same number.
      await trx
        .selectFrom('companies')
        .select('id')
        .where('id', '=', session.companyId)
        .forNoKeyUpdate()
        .execute();
      const { count } = await trx
        .selectFrom('shopDevices')
        .select((eb) => eb.fn.countAll<string>().as('count'))
        .where('companyId', '=', session.companyId)
        .executeTakeFirstOrThrow();
      const row = await trx
        .insertInto('shopDevices')
        .values({
          companyId: session.companyId,
          branchId,
          name: input.name,
          numberPrefix: `${branch.isMain ? '' : `${branch.code}-`}POS${Number(count) + 1}-`,
          codeSha256: hash(code),
          codeExpiresAt: new Date(Date.now() + CODE_MINUTES * 60_000),
          createdBy: session.userId,
        })
        .returning(['id', 'name', 'numberPrefix', 'codeExpiresAt'])
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'shop_device.added',
        entityType: 'shop_device',
        entityId: row.id,
        after: { name: row.name, numberPrefix: row.numberPrefix },
      });
      return { ...row, code: `${code.slice(0, 5)}-${code.slice(5)}` };
    });
  }

  /** Later sales are refused. Sales from before this moment must still be reported, so they still come in. */
  stop(session: Session, id: string) {
    return this.db.transaction().execute(async (trx) => {
      const row = await trx
        .updateTable('shopDevices')
        .set({ stoppedAt: new Date(), codeExpiresAt: new Date() })
        .where('companyId', '=', session.companyId)
        .where('id', '=', id)
        .where('stoppedAt', 'is', null)
        .returning('name')
        .executeTakeFirst();
      if (!row) throw notFound('The shop computer');
      await this.audit.record(trx, {
        companyId: session.companyId,
        userId: session.userId,
        action: 'shop_device.stopped',
        entityType: 'shop_device',
        entityId: id,
        after: row,
      });
      return { ok: true };
    });
  }

  /**
   * Connects a shop computer. It made its own key, and only the public half comes here. When the
   * answer gets lost, the same computer can ask once more with the same code.
   */
  async pair(input: z.output<typeof pairInput>): Promise<Paired> {
    const wrong = () => new AppError(400, 'This code is wrong or too old. Ask the owner for a new one.');
    const point = Buffer.from(input.publicKey, 'base64');
    const spki = Buffer.concat([KEY_START, point]);
    if (!provesKey(spki, input.code, input.proof))
      throw new AppError(400, 'This computer could not prove that it has the key.');
    const token = `gd_${randomBytes(24).toString('base64url')}`;
    const device = await this.db.transaction().execute(async (trx) => {
      const found = await trx
        .selectFrom('shopDevices')
        .selectAll()
        .where('codeSha256', '=', hash(input.code))
        .where('codeExpiresAt', '>', new Date())
        .forUpdate()
        .executeTakeFirst();
      if (!found || (found.publicKey && found.publicKey !== input.publicKey)) throw wrong();
      if (found.unitId)
        return trx
          .updateTable('shopDevices')
          .set({ tokenSha256: hash(token) })
          .where('id', '=', found.id)
          .returningAll()
          .executeTakeFirstOrThrow();
      const company = await trx
        .selectFrom('companies')
        .select('legalName')
        .where('id', '=', found.companyId)
        .executeTakeFirstOrThrow();
      const pem = `-----BEGIN PUBLIC KEY-----\n${spki.toString('base64')}\n-----END PUBLIC KEY-----\n`;
      const certificate = await createCertificateFor(pem, company.legalName);
      const unit = await trx
        .insertInto('units')
        .values({
          companyId: found.companyId,
          branchId: found.branchId,
          name: `${found.numberPrefix}${found.name}`,
          kind: 'shop',
          mode: 'test',
          certificateExpiresAt: readCertificate(certificate).expiresAt,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await this.audit.record(trx, {
        companyId: found.companyId,
        userId: null,
        action: 'shop_device.connected',
        entityType: 'shop_device',
        entityId: found.id,
        after: { name: found.name },
      });
      return trx
        .updateTable('shopDevices')
        .set({
          unitId: unit.id,
          tokenSha256: hash(token),
          publicKey: input.publicKey,
          certificate,
          lastSeenAt: new Date(),
        })
        .where('id', '=', found.id)
        .returningAll()
        .executeTakeFirstOrThrow();
    });
    return { token, certificate: toShop(device.certificate!), state: await this.state(device as Device) };
  }

  /** Who is asking, from the token of a connected shop computer. */
  async find(token: string | undefined): Promise<Device> {
    const row = token
      ? await this.db
          .updateTable('shopDevices')
          .set({ lastSeenAt: new Date() })
          .where('tokenSha256', '=', hash(token))
          .returningAll()
          .executeTakeFirst()
      : undefined;
    if (!row) throw new AppError(401, 'This shop computer is not connected.');
    return row as Device;
  }

  /** Everything the shop computer keeps for the time without internet. */
  async state(device: Device): Promise<ShopState> {
    const [company, branch, unit, products, { problem, stoppedAt }] = await Promise.all([
      this.db
        .selectFrom('companies')
        .selectAll()
        .where('id', '=', device.companyId)
        .executeTakeFirstOrThrow(),
      this.db.selectFrom('branches').selectAll().where('id', '=', device.branchId).executeTakeFirstOrThrow(),
      this.db
        .selectFrom('units')
        .select('lastCounter')
        .where('id', '=', device.unitId)
        .executeTakeFirstOrThrow(),
      this.db
        .selectFrom('products')
        .select(['id', 'kind', 'name', 'unitCode', 'unitPrice', 'taxCategory', 'taxReasonCode'])
        .where('companyId', '=', device.companyId)
        .where('archivedAt', 'is', null)
        .orderBy('name')
        .execute(),
      this.db
        .selectFrom('shopDevices')
        .select(['problem', 'stoppedAt'])
        .where('id', '=', device.id)
        .executeTakeFirstOrThrow(),
    ]);
    return {
      company: company.legalName,
      name: device.name,
      numberPrefix: device.numberPrefix,
      seller: sellerOf(company, branch),
      products,
      nextCounter: Number(unit.lastCounter) + 1,
      isStopped: stoppedAt !== null,
      problem,
      now: new Date().toISOString(),
    };
  }
}

function provesKey(spki: Buffer, code: string, proof: string): boolean {
  try {
    const key = createPublicKey({ key: spki, format: 'der', type: 'spki' });
    return createVerify('sha256').update(code).verify(key, proof, 'base64');
  } catch {
    return false;
  }
}

function toShop(pem: string): ShopCertificate {
  const { body, digest, issuer, serialNumber, publicKey, signature } = readCertificate(pem);
  return {
    body,
    digest,
    issuer,
    serialNumber,
    publicKey: toBase64(publicKey),
    signature: toBase64(signature),
  };
}
