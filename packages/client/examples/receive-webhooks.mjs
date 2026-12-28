// Prints each webhook message after checking its signature.
// WEBHOOK_SECRET=whsec_... node packages/client/examples/receive-webhooks.mjs
import { createServer } from 'node:http';
import { verifyWebhook } from '@gulf/client';

const seen = new Set();
createServer(async (request, response) => {
  let body = '';
  for await (const part of request) body += part;
  const isReal = await verifyWebhook(
    process.env.WEBHOOK_SECRET ?? '',
    body,
    request.headers['x-gulf-signature'],
  );
  if (!isReal) return response.writeHead(401).end();
  // Answer first, work later. A message can come twice, so look at its ID.
  response.writeHead(200).end();
  const id = request.headers['x-gulf-message'];
  if (seen.has(id)) return;
  seen.add(id);
  const { event, data } = JSON.parse(body);
  console.log(event, data);
}).listen(4100, () => console.log('Waiting for messages on http://localhost:4100'));
