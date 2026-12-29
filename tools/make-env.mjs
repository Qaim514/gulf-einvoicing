// Makes your .env file from .env.example, with new random secrets. It never changes a file that exists.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { connect } from 'node:net';

/** Another program may already use a port, for example a PostgreSQL that is installed on this computer. */
const isTaken = (port) =>
  new Promise((resolve) => {
    const socket = connect(port, 'localhost');
    socket.on('connect', () => resolve(true)).on('error', () => resolve(false));
    socket.on('connect', () => socket.destroy());
  });

let text = readFileSync('.env.example', 'utf8').replace(
  /^(SESSION_SECRET|PROVIDER_SECRET)=$/gm,
  (_, name) => `${name}=${randomBytes(32).toString('hex')}`,
);
const notes = [];
for (const [usual, name] of [
  [5432, 'PostgreSQL'],
  [6379, 'Redis'],
  [3000, 'the API'],
]) {
  let port = usual;
  while (await isTaken(port)) port += 1;
  if (port === usual) continue;
  // Only as a whole number, so a secret that contains these digits stays as it is.
  text = text.replace(new RegExp(`(?<=[:=])${usual}\\b`, 'g'), port);
  notes.push(`Port ${usual} is in use, so ${name} gets port ${port}.`);
}
try {
  writeFileSync('.env', text, { flag: 'wx', mode: 0o600 });
  console.log(['Made .env with new secrets.', ...notes].join('\n'));
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log('You already have a .env file. Nothing changed.');
}
