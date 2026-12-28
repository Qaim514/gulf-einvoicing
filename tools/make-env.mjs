// Makes your .env file from .env.example, with new random secrets. It never changes a file that exists.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const text = readFileSync('.env.example', 'utf8').replace(
  /^(SESSION_SECRET|PROVIDER_SECRET)=$/gm,
  (_, name) => `${name}=${randomBytes(32).toString('hex')}`,
);
try {
  writeFileSync('.env', text, { flag: 'wx', mode: 0o600 });
  console.log('Made .env with new secrets.');
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('You already have a .env file. Nothing changed.');
}
