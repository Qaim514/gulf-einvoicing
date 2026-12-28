import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Injectable } from '@nestjs/common';
import { Config } from '../../config/config.js';

export interface UnitSecret {
  privateKeyPem: string;
  certificatePem: string;
  /** Login for ZATCA's sandbox. Test units do not have it. */
  apiUser?: string;
  apiPassword?: string;
}

/**
 * Keeps signing keys in files that only this user can read. The database holds
 * just the name. A real product would use a key vault here instead.
 */
@Injectable()
export class SecretStore {
  private readonly cache = new Map<string, object>();

  constructor(private readonly config: Config) {}

  async save(secret: object): Promise<string> {
    const name = randomUUID();
    await mkdir(this.config.SECRETS_DIR, { recursive: true, mode: 0o700 });
    await writeFile(join(this.config.SECRETS_DIR, `${name}.json`), JSON.stringify(secret), {
      mode: 0o600,
      flag: 'wx',
    });
    this.cache.set(name, secret);
    return name;
  }

  async remove(name: string): Promise<void> {
    this.cache.delete(name);
    await rm(join(this.config.SECRETS_DIR, `${name}.json`), { force: true });
  }

  async read<T extends object = UnitSecret>(name: string): Promise<T> {
    const cached = this.cache.get(name);
    if (cached) return cached as T;
    if (!/^[0-9a-f-]{36}$/.test(name)) throw new Error('Unknown secret name');
    const secret = JSON.parse(await readFile(join(this.config.SECRETS_DIR, `${name}.json`), 'utf8')) as T;
    this.cache.set(name, secret);
    return secret;
  }
}
