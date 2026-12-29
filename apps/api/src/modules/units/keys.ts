import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** Runs a job in a private folder and always removes it, because it holds a key. */
async function inPrivateFolder<T>(job: (folder: string) => Promise<T>): Promise<T> {
  const folder = await mkdtemp(join(tmpdir(), 'gulf-'));
  try {
    return await job(folder);
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}

/** Removes characters that have a meaning in an OpenSSL settings file. */
const clean = (value: string): string =>
  value
    .replace(/[^\p{L}\p{N} .,|&()-]/gu, ' ')
    .trim()
    .slice(0, 64);

const newKey = (path: string) =>
  run('openssl', ['ecparam', '-name', 'secp256k1', '-genkey', '-noout', '-out', path]);

const testSettings = (name: string): string =>
  `[req]\nprompt = no\nutf8 = yes\nstring_mask = utf8only\ndistinguished_name = name\n[name]\nC = SA\nO = ${clean(name) || 'Test'}\nCN = TEST ONLY\n`;

/** Node.js cannot make certificates on ZATCA's curve, so OpenSSL does it. */
export function createTestCertificate(
  name: string,
): Promise<{ privateKeyPem: string; certificatePem: string }> {
  return inPrivateFolder(async (folder) => {
    const key = join(folder, 'key.pem');
    const settings = join(folder, 'openssl.cnf');
    await newKey(key);
    await writeFile(settings, testSettings(name));
    const { stdout } = await run('openssl', [
      'req',
      '-new',
      '-x509',
      '-sha256',
      '-days',
      '1825',
      '-key',
      key,
      '-config',
      settings,
    ]);
    return { privateKeyPem: await readFile(key, 'utf8'), certificatePem: stdout };
  });
}

/** A test certificate for a key that was made somewhere else. Only its public half comes here. */
export function createCertificateFor(publicKeyPem: string, name: string): Promise<string> {
  return inPrivateFolder(async (folder) => {
    const at = (file: string): string => join(folder, file);
    await newKey(at('issuer.pem'));
    await writeFile(at('public.pem'), publicKeyPem);
    await writeFile(at('openssl.cnf'), testSettings(name));
    const issuer = ['-key', at('issuer.pem'), '-config', at('openssl.cnf')];
    await run('openssl', ['req', '-new', ...issuer, '-out', at('request.pem')]);
    const { stdout } = await run('openssl', [
      'x509',
      '-req',
      '-sha256',
      '-days',
      '1825',
      '-in',
      at('request.pem'),
      '-signkey',
      at('issuer.pem'),
      '-force_pubkey',
      at('public.pem'),
    ]);
    return stdout;
  });
}

export interface CsrData {
  legalName: string;
  taxNumber: string;
  unitName: string;
  unitId: string;
  address: string;
}

/** The certificate request that ZATCA expects, with its own fields for the tax number and unit. */
export function createCsr(data: CsrData): Promise<{ privateKeyPem: string; csrPem: string }> {
  return inPrivateFolder(async (folder) => {
    const key = join(folder, 'key.pem');
    const settings = join(folder, 'openssl.cnf');
    await newKey(key);
    await writeFile(
      settings,
      [
        '[req]',
        'prompt = no',
        'utf8 = yes',
        'distinguished_name = name',
        'req_extensions = extensions',
        '[extensions]',
        '1.3.6.1.4.1.311.20.2 = ASN1:UTF8String:TSTZATCA-Code-Signing',
        'subjectAltName = dirName:unit',
        '[unit]',
        `SN = 1-GulfEInvoicing|2-1.0|3-${data.unitId}`,
        `UID = ${data.taxNumber}`,
        'title = 1100', // This unit sends business and consumer invoices.
        `registeredAddress = ${clean(data.address)}`,
        'businessCategory = Software',
        '[name]',
        `commonName = ${clean(data.unitName)}`,
        `organizationalUnitName = ${clean(data.unitName)}`,
        `organizationName = ${clean(data.legalName)}`,
        'countryName = SA',
      ].join('\n'),
    );
    const { stdout } = await run('openssl', ['req', '-new', '-sha256', '-key', key, '-config', settings]);
    return { privateKeyPem: await readFile(key, 'utf8'), csrPem: stdout };
  });
}
