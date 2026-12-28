// Sends one invoice and waits for the answer.
// GULF_API_KEY=gk_test_... node packages/client/examples/send-invoice.mjs
import { GulfClient, GulfError } from '@gulf/client';

const gulf = new GulfClient({
  apiKey: process.env.GULF_API_KEY ?? '',
  baseUrl: process.env.GULF_URL ?? 'http://localhost:3000',
});

try {
  const customer = await gulf.customers.create({
    type: 'business',
    legalName: 'Corniche Trading LLC',
    taxNumber: '100765432100003',
    registrationScheme: 'TL',
    registrationNumber: '654321',
    registrationAuthority: 'Abu Dhabi Department of Economic Development',
    street: 'Corniche Road',
    city: 'Abu Dhabi',
    regionCode: 'AUH',
    country: 'AE',
  });
  const draft = await gulf.invoices.create({
    customerId: customer.id,
    paymentMeansCode: '10',
    dueDate: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
    lines: [
      { name: 'Consulting', description: 'One hour', unitCode: 'HUR', quantity: '1', unitPrice: '350' },
    ],
  });
  const { number } = await gulf.invoices.issue(draft.id);
  console.log(`Sent as ${number}. Waiting for the answer.`);
  const { invoice, problems } = await gulf.invoices.waitUntilDone(draft.id);
  console.log(`${number} is ${invoice.status}.`, ...problems.map((problem) => `\n- ${problem.message}`));
} catch (error) {
  if (!(error instanceof GulfError)) throw error;
  console.error(error.message);
  for (const { message } of [...error.problems, ...error.findings]) console.error(`- ${message}`);
  process.exitCode = 1;
}
