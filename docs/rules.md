# Rules

Every rule is one small function with its own test in `packages/core`. This file is made by `pnpm docs:rules`.

After these rules, the app also runs the official rule files (ZATCA 3.4.9 and PINT AE 1.0.5). Run `pnpm rules:fetch` to install them.

## Both countries

| Code           | Rule                                                            | Level | Source   | Checked on |
| -------------- | --------------------------------------------------------------- | ----- | -------- | ---------- |
| APP-LINES      | An invoice has at least one line with a value                   | error | Own rule | 2026-12-28 |
| APP-TOTALS     | Lines, tax and totals add up exactly                            | error | Own rule | 2026-12-28 |
| APP-RATE       | Each line uses the tax rate of its category on the supply date  | error | Own rule | 2026-12-28 |
| APP-TAX-REASON | A line without tax says why, with an official code              | error | Own rule | 2026-12-28 |
| APP-CREDIT     | A credit note points to its original invoice and gives a reason | error | Own rule | 2026-12-28 |
| APP-BUYER      | A business invoice names its buyer                              | error | Own rule | 2026-12-28 |

## Saudi Arabia

| Code                    | Rule                                                              | Level | Source                                                                                                                                              | Checked on |
| ----------------------- | ----------------------------------------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| BR-KSA-40               | The seller tax number has 15 digits and starts and ends with 3    | error | https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf (zatca-1.2) | 2026-12-28 |
| BR-KSA-08               | The seller has one registration number of a known type            | error | https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf (zatca-1.2) | 2026-12-28 |
| BR-KSA-09               | The seller address is complete                                    | error | https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf (zatca-1.2) | 2026-12-28 |
| BR-KSA-37               | The seller building number has 4 digits                           | error | https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf (zatca-1.2) | 2026-12-28 |
| BR-KSA-66               | The seller postal code has 5 digits                               | error | https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf (zatca-1.2) | 2026-12-28 |
| BR-KSA-44               | A Saudi buyer tax number has 15 digits and starts and ends with 3 | error | https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf (zatca-1.2) | 2026-12-28 |
| BR-CUSTOM-VALIDATION-01 | The buyer is not the seller                                       | error | https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf (zatca-1.2) | 2026-12-28 |
| BR-KSA-81               | A business buyer without a tax number has another ID              | error | https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf (zatca-1.2) | 2026-12-28 |
| BR-KSA-63               | A Saudi business buyer has a complete address                     | error | https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf (zatca-1.2) | 2026-12-28 |
| BR-KSA-67               | A Saudi buyer postal code has 5 digits                            | error | https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf (zatca-1.2) | 2026-12-28 |
| BR-KSA-15               | A business invoice has a supply date                              | error | https://zatca.gov.sa/ar/E-Invoicing/SystemsDevelopers/Documents/20230519_ZATCA_Electronic_Invoice_XML_Implementation_Standard_%20vF.pdf (zatca-1.2) | 2026-12-28 |

## United Arab Emirates

| Code            | Rule                                                                   | Level | Source                                                                                                          | Checked on |
| --------------- | ---------------------------------------------------------------------- | ----- | --------------------------------------------------------------------------------------------------------------- | ---------- |
| APP-AE-CONSUMER | Consumer invoices are not part of UAE e-invoicing for now              | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-132-ae      | Tax numbers have 15 digits, start with 1 and end with 03               | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-143-ae      | The seller address is complete                                         | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-144-ae      | The buyer address is complete                                          | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-128-ae      | Every UAE address has an emirate code                                  | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-173-ae      | The seller has a licence or other registration, and says who issued it | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-148-ae      | The seller tax ID is 10 digits and starts with 1                       | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| APP-AE-ADDRESS  | A UAE buyer has an electronic address                                  | error | https://mof.gov.ae/wp-content/uploads/2026/10/UAE-Electronic-Invoicing-Guidelines_En.pdf (mof-guidelines-2.1)   | 2026-12-28 |
| ibr-154-ae      | The transaction type is exactly 8 digits of 0 or 1                     | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-190-ae      | Standard-rated lines use exactly 5.00                                  | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-159-ae      | An invoice in another currency has an exchange rate to AED             | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-127-ae      | An invoice with money to pay has a due date                            | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-191-ae      | An invoice says how it is paid                                         | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-192-ae      | A bank transfer names the account                                      | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-125-ae      | Every line has a description                                           | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-184-ae      | Goods have an HS code                                                  | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-151-ae      | A tax invoice has at least one taxable line                            | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
| ibr-158-ae      | A credit note has an official reason code                              | error | https://docs.peppol.eu/poac/ae/v1.0.5/pint-ae/trn-invoice/rule/PINT-jurisdiction-aligned-rules/ (pint-ae-1.0.5) | 2026-12-28 |
