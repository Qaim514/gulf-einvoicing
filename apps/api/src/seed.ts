import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { customerInput, invoiceInput, type LineFields, productInput, registerInput } from '@gulf/contracts';
import { addDays, localDateTime } from '@gulf/core';
import { AppModule } from './app.module.js';
import { loadConfig } from './config/config.js';
import { AuthService } from './modules/auth/auth.service.js';
import { CustomersService } from './modules/customers/customers.js';
import { InvoicesService } from './modules/invoices/invoices.service.js';
import { IssueService } from './modules/invoices/issue.service.js';
import { ProductsService } from './modules/products/products.js';

/** Invented companies for a demo. Their tax numbers only have the right shape. */
const config = loadConfig();
if (config.NODE_ENV === 'production' && !process.env['DEMO_PASSWORD'])
  throw new Error('Set DEMO_PASSWORD for a public demo.');
const password = process.env['DEMO_PASSWORD'] ?? 'demo-password';
const app = await NestFactory.createApplicationContext(AppModule.with(config), { logger: ['error', 'warn'] });
const auth = app.get(AuthService);

const DEMOS = [
  {
    company: {
      country: 'SA',
      legalName: 'Najd Software',
      legalNameAr: 'شركة نجد للبرمجيات',
      taxNumber: '310122393500003',
      registrationScheme: 'CRN',
      registrationNumber: '1010010000',
      street: 'Prince Sultan Street',
      buildingNumber: '2322',
      district: 'Al Murabba',
      city: 'Riyadh',
      postalCode: '23333',
    },
    name: 'saudi',
    customers: [
      {
        type: 'business',
        legalName: 'Hijaz Trading',
        taxNumber: '399999999900003',
        street: 'Salah Al Din',
        buildingNumber: '1111',
        district: 'Al Murooj',
        city: 'Jeddah',
        postalCode: '12222',
        country: 'SA',
      },
      {
        type: 'business',
        legalName: 'شركة الأفق للمقاولات',
        taxNumber: '311111111100003',
        street: 'King Fahd Road',
        buildingNumber: '4567',
        district: 'Al Olaya',
        city: 'Riyadh',
        postalCode: '12211',
        country: 'SA',
      },
    ],
  },
  {
    company: {
      country: 'AE',
      legalName: 'Creek Software LLC',
      taxNumber: '100123456700003',
      registrationScheme: 'TL',
      registrationNumber: '123456',
      registrationAuthority: 'Dubai Economy and Tourism',
      bankAccount: 'AE070331234567890123456',
      street: 'Al Khaleej Street',
      city: 'Dubai',
      regionCode: 'DXB',
    },
    name: 'uae',
    customers: [
      {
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
      },
    ],
  },
] as const;

for (const demo of DEMOS) {
  const owner = `owner@${demo.name}.example`;
  const exists = await auth.login(owner, password).catch(() => null);
  if (exists) {
    console.log(`${demo.company.legalName} is already there.`);
    continue;
  }
  const token = await auth.register(
    registerInput.parse({ company: demo.company, fullName: 'Demo Owner', email: owner, password }),
  );
  const session = (await auth.readSession(token))!;
  await auth.addUser(session, {
    fullName: 'Demo Accountant',
    email: `accountant@${demo.name}.example`,
    password,
    role: 'accountant',
    branchId: null,
  });
  await auth.addUser(session, {
    fullName: 'Demo Viewer',
    email: `viewer@${demo.name}.example`,
    password,
    role: 'viewer',
    branchId: null,
  });
  const customers: { id: string }[] = [];
  for (const customer of demo.customers)
    customers.push(await app.get(CustomersService).create(session, customerInput.parse(customer)));
  const consulting = {
    kind: 'service',
    name: 'Consulting',
    description: 'Consulting by the hour',
    unitCode: 'HUR',
    unitPrice: '350',
    taxCategory: 'S',
  } as const;
  const printer = {
    kind: 'goods',
    name: 'Receipt printer',
    description: 'Thermal printer for shops',
    unitCode: 'H87',
    unitPrice: '620.50',
    taxCategory: 'S',
    classificationCode: '84433210',
  } as const;
  for (const product of [consulting, printer])
    await app.get(ProductsService).create(session, productInput.parse(product));

  const today = localDateTime(session.country, new Date()).date;
  const base = {
    paymentMeansCode: session.country === 'SA' ? '10' : '30',
    supplyDate: today,
    dueDate: addDays(today, 30),
  };
  const lines = (quantity: string, discountAmount = '0'): LineFields[] => [
    { ...consulting, quantity, discountAmount },
    { ...printer, quantity: '1' },
  ];
  const invoices = [
    { ...base, customerId: customers[0]!.id, lines: lines('8') },
    { ...base, customerId: customers.at(-1)!.id, lines: lines('12.5', '100') },
    ...(session.country === 'SA' ? [{ ...base, buyerType: 'consumer', lines: lines('1') }] : []),
  ];
  for (const invoice of invoices) {
    const { id } = await app.get(InvoicesService).create(session, invoiceInput.parse(invoice));
    await app.get(IssueService).issue(session, id, randomUUID());
  }
  await app
    .get(InvoicesService)
    .create(
      session,
      invoiceInput.parse({ customerId: customers[0]!.id, lines: [{ ...consulting, quantity: '3' }] }),
    );
  console.log(`${demo.company.legalName} is ready.`);
}
console.log(`Log in as owner@saudi.example or owner@uae.example. The password is ${password}`);
await app.close();
process.exit(0);
