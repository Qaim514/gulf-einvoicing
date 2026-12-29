// Sends invented invoices to ZATCA's sandbox and writes what it says to docs/sandbox.md.
// Run it after `pnpm build`:   pnpm sandbox   (add a base address to try it on the fake provider)
import { randomInt, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createCsr } from '../apps/api/dist/modules/units/keys.js';
import {
  buildSaudiXml,
  calculate,
  FIRST_HASH,
  localDateTime,
  signSaudiXml,
} from '../packages/core/dist/index.js';

const SANDBOX = 'https://gw-fatoora.zatca.gov.sa/e-invoicing/developer-portal';
const base = process.argv[2] ?? SANDBOX;
// The sandbox gives everyone a certificate with this tax number, and the seller must have the same one.
const TAX_NUMBER = '399999999900003';
const seller = {
  legalName: 'Najd Software',
  taxNumber: TAX_NUMBER,
  registrationScheme: 'CRN',
  registrationNumber: '1010010000',
  street: 'Prince Sultan Street',
  buildingNumber: '2322',
  district: 'Al Murabba',
  city: 'Riyadh',
  postalCode: '23333',
  country: 'SA',
};
const buyer = {
  legalName: 'Hijaz Trading',
  taxNumber: '399999999800003',
  street: 'Salah Al Din',
  buildingNumber: '1111',
  district: 'Al Murooj',
  city: 'Jeddah',
  postalCode: '12222',
  country: 'SA',
};
const abroad = {
  legalName: 'Karachi Traders',
  registrationScheme: 'OTH',
  registrationNumber: '4501234',
  street: 'Shahrah-e-Faisal',
  city: 'Karachi',
  country: 'PK',
};
const line = (change = {}) => ({
  kind: 'service',
  name: 'Consulting',
  unitCode: 'HUR',
  quantity: '2.5',
  unitPrice: '350',
  discountAmount: '0',
  taxCategory: 'S',
  taxRate: '15.00',
  ...change,
});
const without = (taxCategory, taxReasonCode, name) =>
  line({ taxCategory, taxReasonCode, name, taxRate: '0.00' });
const business = { buyerType: 'business', buyer, lines: [line()] };
const consumer = { buyerType: 'consumer', buyer: null, lines: [line()] };
const credit = { type: 'credit_note', creditReason: 'Wrong price' };

/** What the app can make. The sandbox should accept each of these. */
const GOOD = [
  ['Business invoice', business],
  ['Business credit note', { ...business, ...credit }],
  ['Consumer invoice', consumer],
  ['Consumer credit note', { ...consumer, ...credit }],
  ['Discount on a line', { ...business, lines: [line({ discountAmount: '25' }), line()] }],
  [
    'Prices with many decimals',
    {
      ...consumer,
      lines: [
        line({ quantity: '3', unitPrice: '33.333333' }),
        line({ quantity: '0.333', unitPrice: '9.99' }),
      ],
    },
  ],
  [
    'Arabic names and signs',
    {
      ...business,
      buyer: { ...buyer, legalName: 'شركة الحجاز & <أبناء>' },
      lines: [line({ name: 'استشارات "عاجلة"' })],
    },
  ],
  [
    'Export of services, zero tax',
    { ...business, buyer: abroad, lines: [without('Z', 'VATEX-SA-33', 'Remote work')] },
  ],
  ['Exempt financial service', { ...business, lines: [without('E', 'VATEX-SA-29', 'Loan fee')] }],
  ['Outside of the tax', { ...business, lines: [without('O', 'VATEX-SA-OOS', 'Deposit')] }],
  [
    'Four kinds of tax on one invoice',
    {
      ...business,
      lines: [
        line(),
        without('Z', 'VATEX-SA-33', 'Remote work'),
        without('E', 'VATEX-SA-29', 'Loan fee'),
        without('O', 'VATEX-SA-OOS', 'Deposit'),
      ],
    },
  ],
  ['In US dollars', { ...business, currency: 'USD', exchangeRate: '3.75' }],
];
const other = await createCsr({
  legalName: 'Other',
  taxNumber: TAX_NUMBER,
  unitName: 'Other',
  unitId: randomUUID(),
  address: 'Riyadh',
});
const changed =
  (change) =>
  ({ body, xml }) => ({ ...body, invoice: encode(change(xml)) });
/**
 * Files that are wrong on purpose. The sandbox should refuse them, except in the steps
 * in `skips`: we saw that it does not look at this mistake there.
 */
const BAD = [
  {
    name: 'The hash belongs to another file',
    change: business,
    spoil: ({ body }) => ({ ...body, invoiceHash: FIRST_HASH }),
  },
  {
    name: 'The total was changed after signing',
    change: business,
    spoil: changed((xml) => xml.replaceAll('1006.25', '1006.26')),
  },
  {
    name: 'The seller invoices itself',
    change: { ...business, buyer: { ...buyer, taxNumber: TAX_NUMBER } },
  },
  {
    name: 'The seller has another tax number than the certificate',
    change: { ...business, seller: { ...seller, taxNumber: '310122393500003' } },
    skips: ['Check'],
  },
  {
    name: 'The QR code belongs to another invoice',
    change: consumer,
    spoil: changed((xml) => xml.replace(/(>QR<[^]*?"text\/plain">)[^<]+/, `$1${otherQr}`)),
  },
  {
    name: 'The signing time was changed in the stamp',
    change: consumer,
    spoil: changed((xml) => xml.replace(/(<xades:SigningTime>)\d{4}/, '$12020')),
    skips: ['Check'],
  },
  {
    name: 'Signed with another key',
    change: consumer,
    ownSigner: { privateKeyPem: other.privateKeyPem },
    skips: ['Check', 'Send'],
  },
];

const encode = (text) => Buffer.from(text).toString('base64');
const certificateOf = (issued) =>
  `-----BEGIN CERTIFICATE-----\n${Buffer.from(issued.binarySecurityToken, 'base64')}\n-----END CERTIFICATE-----\n`;

async function post(path, body, login, headers = {}) {
  const response = await fetch(base + path, {
    method: 'POST',
    signal: AbortSignal.timeout(30_000),
    headers: {
      'content-type': 'application/json',
      accept: 'application/json',
      'accept-language': 'en',
      'accept-version': 'V2',
      ...(login && { authorization: `Basic ${encode(`${login.binarySecurityToken}:${login.secret}`)}` }),
      ...headers,
    },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  try {
    return { status: response.status, json: JSON.parse(text), text };
  } catch {
    return { status: response.status, json: null, text };
  }
}
async function certificateFrom(path, body, login, headers) {
  const { status, json, text } = await post(path, body, login, headers);
  if (status !== 200 || !json?.binarySecurityToken)
    throw new Error(`${path} answered ${status}: ${text.slice(0, 600)}`);
  return json;
}

let counter = 0;
let previousHash = FIRST_HASH;
let lastNumber = '';
function make(change, signer) {
  const { lines, ...rest } = change;
  counter += 1;
  const now = localDateTime('SA', new Date());
  const number = `TEST-${String(counter).padStart(4, '0')}`;
  const model = {
    country: 'SA',
    type: 'invoice',
    uuid: randomUUID(),
    issueDate: now.date,
    issueTime: now.time,
    supplyDate: now.date,
    currency: 'SAR',
    exchangeRate: '1',
    paymentMeansCode: '10',
    seller,
    ...calculate(lines, rest.exchangeRate),
    ...rest,
    number,
    ...(rest.type === 'credit_note' && { originalNumber: lastNumber, originalIssueDate: now.date }),
    counter,
    previousHash,
  };
  const { xml, hash } = signSaudiXml(buildSaudiXml(model), model, signer);
  previousHash = hash;
  lastNumber = number;
  return { xml, body: { invoiceHash: hash, uuid: model.uuid, invoice: encode(xml) } };
}

function read({ status, json, text }) {
  const results = json?.validationResults;
  const list = (messages) => (messages ?? []).map(({ code, message }) => ({ code, message }));
  return {
    status,
    verdict: json?.clearanceStatus ?? json?.reportingStatus ?? results?.status ?? '',
    errors: list(results?.errorMessages),
    warnings: list(results?.warningMessages),
    other: results ? '' : text.slice(0, 300),
  };
}

const { privateKeyPem, csrPem } = await createCsr({
  legalName: seller.legalName,
  taxNumber: TAX_NUMBER,
  unitName: `Till ${randomInt(10_000)}`,
  unitId: randomUUID(),
  address: '2322 Prince Sultan Street Riyadh',
});
const first = await certificateFrom('/compliance', { csr: encode(csrPem) }, undefined, { otp: '123345' });
console.log('First certificate: ready');
// A correct QR code, but of another invoice.
const otherQr =
  /"text\/plain">([^<]+)<\/cbc:EmbeddedDocumentBinaryObject><\/cac:Attachment><\/cac:AdditionalDocumentReference><cac:Signature>/.exec(
    make(consumer, { privateKeyPem, certificatePem: certificateOf(first) }).xml,
  )[1];
const cases = [
  ...GOOD.map(([name, change]) => ({ name, change, isGood: true })),
  ...BAD.map((one) => ({ ...one, isGood: false })),
];
/** Per case and step: was it accepted, and what did the sandbox say? */
const answers = new Map(cases.map(({ name }) => [name, {}]));
const surprises = [];
async function run(step, login, send) {
  const signer = { privateKeyPem, certificatePem: certificateOf(login) };
  for (const { name, change, isGood, spoil, ownSigner, skips } of cases) {
    const file = make(change, { ...signer, ...ownSigner });
    const answer = read(await send(spoil ? spoil(file) : file.body, change));
    const isAccepted = answer.status === 200 || answer.status === 202;
    const isExpected = isAccepted === isGood || Boolean(skips?.includes(step));
    answers.get(name)[step] = { ...answer, isAccepted };
    if (!isExpected) surprises.push(`${step}: ${name}`);
    console.log(isExpected ? 'ok  ' : 'LOOK', step, '|', name, '|', answer.status, answer.verdict);
    for (const one of [...answer.errors, ...answer.warnings]) console.log('       ', one.code, one.message);
    if (answer.other) console.log('       ', answer.other);
  }
}
await run('Check', first, (body) => post('/compliance/invoices', body, first));
const final = await certificateFrom(
  '/production/csids',
  { compliance_request_id: String(first.requestID) },
  first,
);
console.log('Second certificate: ready');
await run('Send', final, (body, { buyerType }) =>
  buyerType === 'business'
    ? post('/invoices/clearance/single', body, final, { 'clearance-status': '1' })
    : post('/invoices/reporting/single', body, final, { 'clearance-status': '0' }),
);

const steps = ['Check', 'Send'];
const all = (isGood) =>
  cases
    .filter((one) => one.isGood === isGood)
    .flatMap(({ name, skips }) =>
      steps.map((step) => ({ ...answers.get(name)[step], isSkipped: Boolean(skips?.includes(step)) })),
    );
const right = all(true);
const wrong = all(false).filter((one) => !one.isSkipped);
const accepted = right.filter((one) => one.isAccepted).length;
const refused = wrong.filter((one) => !one.isAccepted).length;
const warnings = right.filter((one) => one.warnings.length > 0).length;
console.log(`Accepted ${accepted} of ${right.length} correct files (${warnings} with a warning).`);
console.log(`Refused ${refused} of ${wrong.length} wrong files that it looks at.`);
if (surprises.length > 0) {
  console.log(`Not as expected:\n  ${surprises.join('\n  ')}`);
  process.exitCode = 1;
}

if (base === SANDBOX) {
  const table = (isGood, cell) =>
    [
      `| ${isGood ? 'Correct file' : 'Wrong on purpose'} | Check | Send |`,
      '| --- | --- | --- |',
      ...cases
        .filter((one) => one.isGood === isGood)
        .map(({ name }) => `| ${name} | ${steps.map((step) => cell(answers.get(name)[step])).join(' | ')} |`),
    ].join('\n');
  const codes = ({ errors }) => [...new Set(errors.map((one) => one.code))].join(', ');
  const page = `# ZATCA's sandbox

This page is made by \`pnpm sandbox\`. It sends invented invoices to ZATCA's public test system and writes down the answers. Last run: ${localDateTime('SA', new Date()).date}.

- It accepted **${accepted} of ${right.length}** correct files, ${warnings === 0 ? 'none' : warnings} with a warning.
- It refused **${refused} of ${wrong.length}** files that were wrong on purpose, not counting the mistakes it does not look at.

"Check" is the compliance check that comes before the certificate for real use. "Send" uses that certificate: business invoices are cleared and consumer invoices are reported.

${table(true, (one) => (one.isAccepted ? (one.verdict || 'accepted').toLowerCase().replace('_', ' ') : `**refused**: ${codes(one)}`))}

${table(false, (one) => (one.isAccepted ? 'accepted, it does not look at this' : `refused: ${codes(one)}`))}

## What this does not prove

- Passing the sandbox is not an approval by ZATCA. A real product must still connect to the simulation and the live system with its own tax number.
- The sandbox gives everyone the same certificate for the "Send" step, with the tax number 399999999900003. That certificate does not hold our key, and the sandbox accepts a signature made with another key. So it does not prove that our signatures are right. The tests in \`packages/core\` check the signatures with the certificate's own key.
- It keeps nothing, so it does not notice a missing counter or a wrong previous hash. The app checks its own chain.

## The whole app

\`pnpm sandbox:app\` starts the app, connects a unit to the sandbox and sends invoices and credit notes through the queue. It checks that each one is sent once and accepted, and that the chain is unbroken.
`;
  writeFileSync(new URL('../docs/sandbox.md', import.meta.url), page);
}
