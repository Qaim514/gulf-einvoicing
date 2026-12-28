type Child = string | null | undefined | false | Child[];
type Attributes = Record<string, string | null | undefined>;

const escapeText = (value: string): string =>
  value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\r', '&#xD;');

const escapeAttribute = (value: string): string =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('"', '&quot;')
    .replaceAll('\t', '&#x9;')
    .replaceAll('\n', '&#xA;')
    .replaceAll('\r', '&#xD;');

const flatten = (children: Child[]): string =>
  children.map((child) => (Array.isArray(child) ? flatten(child) : child || '')).join('');

/**
 * Writes one element with child elements. The output is already in canonical form:
 * no spaces between elements, sorted attributes and no self-closing tags. That is
 * what makes the Saudi hash the same before and after signing.
 */
export function node(name: string, ...children: Child[]): string {
  const body = flatten(children);
  return body ? `<${name}>${body}</${name}>` : '';
}

/** Writes one element with text. An empty value writes nothing. */
export function leaf(
  name: string,
  value: string | number | null | undefined,
  attributes: Attributes = {},
): string {
  if (value === null || value === undefined || value === '') return '';
  const list = Object.entries(attributes)
    .filter((entry): entry is [string, string] => Boolean(entry[1]))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, text]) => ` ${key}="${escapeAttribute(text)}"`)
    .join('');
  return `<${name}${list}>${escapeText(String(value))}</${name}>`;
}

export const XML_HEADER = '<?xml version="1.0" encoding="UTF-8"?>\n';
const COMMON =
  'xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" ' +
  'xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" ' +
  'xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2"';

export const root = (name: 'Invoice' | 'CreditNote', ...children: Child[]): string =>
  `${XML_HEADER}<${name} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${name}-2" ${COMMON}>${flatten(children)}</${name}>`;

export const taxScheme = (): string => node('cac:TaxScheme', leaf('cbc:ID', 'VAT'));
