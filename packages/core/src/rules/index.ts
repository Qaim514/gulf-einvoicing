import type { Country, InvoiceModel } from '../types.js';
import { uaeRules } from './ae.js';
import { commonRules } from './common.js';
import { saudiRules } from './sa.js';
import type { Finding, Rule } from './types.js';

export * from './types.js';
export { isSaudiTaxNumber } from './sa.js';
export { isUaeTaxNumber } from './ae.js';

export const allRules: readonly Rule[] = [...commonRules, ...saudiRules, ...uaeRules];

/** The rules that apply in a country on a given issue date. */
export const rulesFor = (country: Country, date: string, rules = allRules): Rule[] =>
  rules.filter(
    (rule) =>
      (rule.country === 'both' || rule.country === country) &&
      rule.validFrom <= date &&
      (!rule.validTo || date <= rule.validTo),
  );

/** Runs every rule and returns every mistake, not only the first one. */
export function checkInvoice(invoice: InvoiceModel, rules = allRules): Finding[] {
  return runRules(rulesFor(invoice.country, invoice.issueDate, rules), invoice);
}

export const runRules = (rules: readonly Rule[], invoice: InvoiceModel): Finding[] =>
  rules.flatMap((rule) =>
    rule.check(invoice).map((problem) => ({
      ...problem,
      code: rule.code,
      level: rule.level,
      ruleVersion: rule.sourceVersion,
    })),
  );

export const hasErrors = (findings: Pick<Finding, 'level'>[]): boolean =>
  findings.some((finding) => finding.level === 'error');
