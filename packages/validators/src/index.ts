import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import SaxonJS from 'saxon-js';

export interface OfficialFinding {
  code: string;
  level: 'error' | 'warning';
  /** Where the problem is in the XML file. */
  field: string;
  message: string;
}
export interface OfficialRuleSet {
  name: string;
  country: 'SA' | 'AE';
  version: string;
  validFrom: string;
  validTo?: string;
  files: string[];
}

export const officialRuleSets: readonly OfficialRuleSet[] = [
  {
    name: 'ZATCA',
    country: 'SA',
    version: '3.4.9',
    validFrom: '2021-12-04',
    files: ['sa-en16931', 'sa-zatca'],
  },
  {
    name: 'PINT AE',
    country: 'AE',
    version: '1.0.4',
    validFrom: '2026-05-28',
    validTo: '2026-12-02',
    files: ['ae-pint-1.0.4', 'ae-local-1.0.4'],
  },
  {
    name: 'PINT AE',
    country: 'AE',
    version: '1.0.5',
    validFrom: '2026-12-03',
    files: ['ae-pint-1.0.5', 'ae-local-1.0.5'],
  },
];

export const officialRulesFor = (country: 'SA' | 'AE', date: string): OfficialRuleSet | undefined =>
  officialRuleSets.find(
    (set) => set.country === country && set.validFrom <= date && (!set.validTo || date <= set.validTo),
  );

const decode = (text: string): string =>
  text
    .replace(/<[^>]+>/g, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#xD;', ' ')
    .replaceAll('&amp;', '&')
    .replace(/\s+/g, ' ')
    .trim();

/** Reads the failed checks out of the report that every Schematron file produces. */
function readReport(report: string): OfficialFinding[] {
  const failures = report.matchAll(/<svrl:(failed-assert|successful-report)\b([^>]*)>([\s\S]*?)<\/svrl:\1>/g);
  return [...failures].map(([, , attributes = '', body = '']) => {
    const read = (name: string): string | undefined =>
      new RegExp(`\\b${name}="([^"]*)"`).exec(attributes)?.[1];
    const message = decode(/<svrl:text[^>]*>([\s\S]*?)<\/svrl:text>/.exec(body)?.[1] ?? '');
    const code = read('id') ?? /^\[([^\]]+)\]/.exec(message)?.[1] ?? 'unknown';
    return {
      code,
      level: read('flag') === 'warning' ? 'warning' : 'error',
      field: decode(read('location') ?? '')
        .replace(/\*:(\w+)\[namespace-uri\(\)='[^']*'\]/g, '$1')
        .replace(/Q\{[^}]*\}/g, ''),
      message: message.replace(/^\[[^\]]+\]\s*-?\s*/, ''),
    };
  });
}

/** Runs the official rule files. Create one and keep it, because loading takes time. */
export class OfficialValidator {
  private readonly loaded = new Map<string, Promise<object>>();

  constructor(private readonly folder: string) {}

  isReady(set: OfficialRuleSet): boolean {
    return set.files.every((file) => existsSync(join(this.folder, `${file}.sef.json`)));
  }

  async validate(xml: string, set: OfficialRuleSet): Promise<OfficialFinding[]> {
    const findings: OfficialFinding[] = [];
    for (const file of set.files) {
      let stylesheet = this.loaded.get(file);
      if (!stylesheet) {
        stylesheet = readFile(join(this.folder, `${file}.sef.json`), 'utf8').then(
          (text) => JSON.parse(text) as object,
        );
        this.loaded.set(file, stylesheet);
      }
      const { principalResult } = await SaxonJS.transform(
        { stylesheetInternal: await stylesheet, sourceText: xml, destination: 'serialized' },
        'async',
      );
      findings.push(...readReport(principalResult));
    }
    return findings;
  }
}
