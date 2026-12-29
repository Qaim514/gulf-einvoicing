import { FIRST_HASH } from './build.js';
import { inspectSaudiXml } from './sign.js';

export interface StoredDocument {
  id: string;
  counter: number;
  previousHash: string;
  hash: string;
  xml: string;
}
export interface ChainProblem {
  documentId: string;
  counter: number;
  message: string;
}

/**
 * Checks a run of documents in counter order. It works every hash out again from
 * the stored file, so it finds a change even if someone also edits the database.
 * With `publicKeyPem` the signatures are checked with that key instead of the certificate.
 */
export function verifyChain(
  documents: Iterable<StoredDocument>,
  start: { counter: number; hash: string } = { counter: 0, hash: FIRST_HASH },
  publicKeyPem?: string,
): { checked: number; problems: ChainProblem[]; last: { counter: number; hash: string } } {
  const problems: ChainProblem[] = [];
  let last = start;
  let checked = 0;
  for (const document of documents) {
    const report = (message: string): void => {
      problems.push({ documentId: document.id, counter: document.counter, message });
    };
    checked += 1;
    try {
      const file = inspectSaudiXml(document.xml, publicKeyPem);
      if (file.hash !== document.hash || file.hash !== file.stampedHash)
        report('The file was changed after it was signed.');
      if (!file.signatureValid) report('The signature does not match the file.');
      if (file.counter !== document.counter)
        report('The counter in the file is different from the saved counter.');
      if (file.previousHash !== document.previousHash)
        report('The previous hash in the file is different from the saved one.');
    } catch {
      report('The file cannot be read.');
    }
    if (document.counter !== last.counter + 1)
      report(`A document is missing before counter ${document.counter}.`);
    if (document.previousHash !== last.hash) report('It does not point to the document before it.');
    last = { counter: document.counter, hash: document.hash };
  }
  return { checked, problems, last };
}
