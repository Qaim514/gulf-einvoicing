// Downloads the official rule files and compiles them so that Node.js can run them.
// The files come from Maven Central, where the phive-rules project repackages
// ZATCA's and OpenPeppol's own files. The checksums below pin the exact versions.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { unzipSync } from 'fflate';

const run = promisify(execFile);
const out = fileURLToPath(new URL('./rules/', import.meta.url));
const maven = 'https://repo1.maven.org/maven2/com/helger/phive/rules';
const packages = [
  {
    url: `${maven}/phive-rules-zatca/5.1.4/phive-rules-zatca-5.1.4.jar`,
    sha256: '4d2aea733aa996d4556ec0cba5ff011cb485b17a64308d757aa9099a09e361c3',
    files: {
      'sa-en16931': 'external/schematron/3.4.9/CEN-EN16931-UBL.xsl',
      'sa-zatca': 'external/schematron/3.4.9/20210819_ZATCA_E-invoice_Validation_Rules.xsl',
    },
  },
  {
    url: `${maven}/phive-rules-peppol-pint/5.1.4/phive-rules-peppol-pint-5.1.4.jar`,
    sha256: '788eca4ce42e4fdf6ec33aec7776e3cafcab6d8a5fb9204d5c92a669ac6785ae',
    files: {
      'ae-pint-1.0.5': 'external/schematron/pint-ae/2026.11/billing/PINT-UBL-validation-preprocessed.xslt',
      'ae-local-1.0.5': 'external/schematron/pint-ae/2026.11/billing/PINT-jurisdiction-aligned-rules.xslt',
      'ae-pint-1.0.4': 'external/schematron/pint-ae/2026.5/billing/PINT-UBL-validation-preprocessed.xslt',
      'ae-local-1.0.4': 'external/schematron/pint-ae/2026.5/billing/PINT-jurisdiction-aligned-rules.xslt',
    },
  },
];

/** Maven Central sometimes answers "too many requests", so wait and try again. */
async function download(url) {
  for (let attempt = 1; ; attempt += 1) {
    const response = await fetch(url);
    if (response.ok) return new Uint8Array(await response.arrayBuffer());
    if (attempt === 5 || (response.status !== 429 && response.status < 500))
      throw new Error(`${url} answered ${response.status}`);
    await new Promise((resolve) => setTimeout(resolve, 5000 * attempt));
  }
}

await mkdir(out, { recursive: true });
const compiler = fileURLToPath(new URL('../node_modules/xslt3/xslt3.js', import.meta.url));
for (const { url, sha256, files } of packages) {
  const jar = await download(url);
  const actual = createHash('sha256').update(jar).digest('hex');
  if (actual !== sha256) throw new Error(`${url} has checksum ${actual}, expected ${sha256}`);
  const wanted = Object.values(files);
  const entries = unzipSync(jar, { filter: (file) => wanted.includes(file.name) });
  await Promise.all(
    Object.entries(files).map(async ([name, path]) => {
      await writeFile(`${out}${name}.xslt`, entries[path]);
      await run(process.execPath, [
        compiler,
        `-xsl:${out}${name}.xslt`,
        `-export:${out}${name}.sef.json`,
        '-nogo',
      ]);
      const size = (await readFile(`${out}${name}.sef.json`)).length;
      console.log(`${name}: ready (${Math.round(size / 1024)} KB)`);
    }),
  );
}
