import { fileURLToPath } from 'node:url';
import { FakeProvider } from './server.js';

const secret = process.env['PROVIDER_SECRET'];
if (!secret) throw new Error('Set PROVIDER_SECRET in your .env file.');
const port = Number(process.env['FAKE_PROVIDER_PORT'] ?? 4000);
const rulesDir = process.env['RULES_DIR'] ?? fileURLToPath(new URL('../../../tools/rules', import.meta.url));
await new FakeProvider({
  secret,
  appUrl: process.env['API_URL'],
  rulesDir: process.env['OFFICIAL_CHECKS'] === 'false' ? undefined : rulesDir,
}).listen(port, process.env['LISTEN_HOST']);
console.log(`The fake provider listens on port ${port}. It never sends anything to a real authority.`);
