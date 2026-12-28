import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

const PAGE = 'shop/index.html';

/** Writes /shop/worker.js with the list of all files that the shop page needs. */
export function shopWorker(): Plugin {
  return {
    name: 'shop-worker',
    apply: 'build',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const files = new Set<string>();
      const add = (name: string): void => {
        const chunk = bundle[name];
        if (files.has(name) || chunk?.type !== 'chunk') return;
        files.add(name);
        [...chunk.imports, ...chunk.dynamicImports].forEach(add);
      };
      for (const [name, item] of Object.entries(bundle)) {
        if (item.type === 'chunk' && item.facadeModuleId?.endsWith(PAGE)) add(name);
        // Styles, and the fonts for the two scripts that the shop page shows.
        if (/\.css$|-(arabic|latin)-\d+-.*\.woff2$/.test(name)) files.add(name);
      }
      if (![...files].some((name) => name.endsWith('.js')))
        this.error('The shop page is missing from the build.');
      const paths = [`/${PAGE}`, ...[...files].map((name) => `/${name}`)].sort();
      const page = bundle[PAGE];
      const version = createHash('sha256')
        .update(JSON.stringify([paths, page?.type === 'asset' ? String(page.source) : '']))
        .digest('hex')
        .slice(0, 12);
      const source = readFileSync(new URL('src/shop/worker.js', import.meta.url), 'utf8')
        .replace('__VERSION__', `shop-${version}`)
        .replace("['__FILES__']", JSON.stringify(paths));
      this.emitFile({ type: 'asset', fileName: 'shop/worker.js', source });
    },
  };
}
