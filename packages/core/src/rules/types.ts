import type { Country, InvoiceModel } from '../types.js';

export type RuleLevel = 'error' | 'warning';

/** What a rule reports: which field is wrong and how to fix it. */
export interface Problem {
  field: string;
  message: string;
}

export interface Rule {
  code: string;
  country: Country | 'both';
  level: RuleLevel;
  title: string;
  source: string;
  sourceVersion: string;
  /** The day a person last compared this rule with its source. */
  checkedOn: string;
  /** First and last issue date this version of the rule applies to. */
  validFrom: string;
  validTo?: string;
  check: (invoice: InvoiceModel) => Problem[];
}

export interface Finding extends Problem {
  code: string;
  level: RuleLevel;
  ruleVersion: string;
}
