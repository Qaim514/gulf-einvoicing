// Writes docs/rules.md from the rules in the code, so the list can never be out of date.
import { readFileSync, writeFileSync } from 'node:fs';
import { allRules } from '../packages/core/dist/index.js';

const NAMES = { both: 'Both countries', SA: 'Saudi Arabia', AE: 'United Arab Emirates' };
const parts = [
  '# Rules',
  '',
  'Every rule is one small function with its own test in `packages/core`. This file is made by `pnpm docs:rules`.',
  '',
  'After these rules, the app also runs the official rule files (ZATCA 3.4.9 and PINT AE 1.0.5). Run `pnpm rules:fetch` to install them.',
];
for (const country of ['both', 'SA', 'AE']) {
  parts.push(
    '',
    `## ${NAMES[country]}`,
    '',
    '| Code | Rule | Level | Source | Checked on |',
    '| --- | --- | --- | --- | --- |',
  );
  for (const rule of allRules.filter((one) => one.country === country))
    parts.push(
      `| ${rule.code} | ${rule.title} | ${rule.level} | ${rule.source.startsWith('docs/') ? 'Own rule' : `${rule.source} (${rule.sourceVersion})`} | ${rule.checkedOn} |`,
    );
}
const text = `${parts.join('\n')}\n`;
if (process.argv.includes('--check')) {
  if (readFileSync('docs/rules.md', 'utf8') !== text)
    throw new Error('docs/rules.md is old. Run: pnpm docs:rules');
} else writeFileSync('docs/rules.md', text);
