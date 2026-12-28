import { createRequire } from 'node:module';
import bidiFactory from 'bidi-js';
import PDFDocument from 'pdfkit';

const require = createRequire(import.meta.url);
const FONTS = '@expo-google-fonts/ibm-plex-sans-arabic';
export const REGULAR = require.resolve(`${FONTS}/400Regular/IBMPlexSansArabic_400Regular.ttf`);
export const BOLD = require.resolve(`${FONTS}/600SemiBold/IBMPlexSansArabic_600SemiBold.ttf`);
const bidi = bidiFactory();
/** With this list PDFKit shapes a whole run at once. Without it, Arabic words come out in the wrong order. */
const FEATURES: PDFKit.Mixins.OpenTypeFeatures[] = ['kern', 'liga'];

/** Splits mixed Arabic and English text into runs, in the order they appear on paper. */
export function visualRuns(text: string): string[] {
  const { levels } = bidi.getEmbeddingLevels(text, 'auto') as { levels: Uint8Array };
  const runs: { text: string; level: number }[] = [];
  for (let index = 0; index < text.length; index += 1) {
    const last = runs.at(-1);
    if (last && last.level === levels[index]) last.text += text[index];
    else runs.push({ text: text[index]!, level: levels[index]! });
  }
  for (let level = Math.max(0, ...runs.map((run) => run.level)); level > 0; level -= 1)
    for (let start = 0; start < runs.length; start += 1) {
      let end = start;
      while (end < runs.length && runs[end]!.level >= level) end += 1;
      if (end > start) runs.splice(start, end - start, ...runs.slice(start, end).reverse());
      start = Math.max(start, end);
    }
  return runs.map((run) => run.text);
}

export class Page {
  readonly doc = new PDFDocument({
    size: 'A4',
    margin: 48,
    font: REGULAR,
    info: { Producer: 'Gulf e-invoicing' },
  });
  readonly left = 48;
  readonly right = this.doc.page.width - 48;
  y = 48;

  /** Draws one line of text and returns nothing. Long text is cut with three dots. */
  text(
    value: string,
    x: number,
    options: {
      size?: number;
      bold?: boolean;
      color?: string;
      align?: 'left' | 'right';
      width?: number;
      y?: number;
    } = {},
  ): void {
    const { size = 9, bold = false, color = '#1d2327', align = 'left', width = this.right - x } = options;
    this.doc
      .font(bold ? BOLD : REGULAR)
      .fontSize(size)
      .fillColor(color);
    const measure = (part: string): number => this.doc.widthOfString(part, { features: FEATURES });
    let shown = value;
    while (shown.length > 1 && measure(shown) > width) shown = `${shown.replace(/…$/, '').slice(0, -1)}…`;
    const runs = visualRuns(shown);
    const total = runs.reduce((sum, run) => sum + measure(run), 0);
    let at = align === 'right' ? x + width - total : x;
    for (const run of runs) {
      this.doc.text(run, at, options.y ?? this.y, { lineBreak: false, features: FEATURES });
      at += measure(run);
    }
  }

  rule(color = '#c9ced3'): void {
    this.doc.moveTo(this.left, this.y).lineTo(this.right, this.y).lineWidth(0.6).strokeColor(color).stroke();
  }

  /** Starts a new page when the next block does not fit. */
  need(height: number): boolean {
    if (this.y + height < this.doc.page.height - 60) return false;
    this.doc.addPage();
    this.y = 48;
    return true;
  }

  finish(): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      const parts: Buffer[] = [];
      this.doc.on('data', (part: Buffer) => parts.push(part));
      this.doc.on('end', () => resolve(Buffer.concat(parts)));
      this.doc.on('error', reject);
      this.doc.end();
    });
  }
}
