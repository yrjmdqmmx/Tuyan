import { FIGURE_TYPES, LEGACY_CATEGORIES } from '../../packages/figure-taxonomy/src/catalog.js';
import { siteBuild } from './scripts/site-build.mjs';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';
import { readFileSync } from 'node:fs';

export default defineConfig({
  base: process.env.VITE_BASE_PATH || '/',
  plugins: [siteBuild(), react(), {
    // First paint needs names and kinds only. Derive them from the canonical
    // taxonomy on every build. Full schemas and examples stay with the picker.
    name: 'figure-type-display-fields',
    apply: 'build',
    load(id) {
      if (id !== resolve(import.meta.dirname, 'src/lib/figureTypeIndex.js')) return;
      const types=FIGURE_TYPES.map(({id,kind,label,en})=>({id,kind,label,en}));
      return `export const types=${JSON.stringify(types)}, legacy=${JSON.stringify(LEGACY_CATEGORIES)};`;
    },
  }, {
    name: 'scientific-vector-licenses',
    apply: 'build',
    generateBundle() {
      const notice = resolve(import.meta.dirname, '../../packages/figure-taxonomy/THIRD_PARTY_LICENSES.md');
      this.emitFile({ type: 'asset', fileName: 'licenses/scientific-vectors.txt', source: readFileSync(notice, 'utf8') });
    },
  }, {
    // Keep full cover provenance for the source audit, never ship acquisition
    // URLs, credits, review notes or checksums to the reading/search UI.
    name: 'journal-display-fields',
    enforce: 'pre',
    transform(code, id) {
      const [path, query] = id.split('?');
      if (!path.endsWith('/src/data/journal-books.json')) return;
      const onlyAliases = new URLSearchParams(query).has('aliases');
      const books = JSON.parse(code);
      for (const [key, book] of Object.entries(books)) {
        const { category, tags, aliases, description, descriptionSource, homepageUrl, submissionUrl, cover, coverTitle, imprint } = book;
        // Keep the typeset fallback and author-guide label when a book gains an image.
        books[key] = onlyAliases ? { aliases } : { category, tags, aliases, description, descriptionSource, homepageUrl, submissionUrl, coverTitle, imprint,
          ...(cover?.src ? { cover: { src: cover.src, width: cover.width, height: cover.height } } : {}) };
      }
      return { code: JSON.stringify(books), map: null };
    },
  }],
  build: {
    // dist/.vite/manifest.json feeds the critical-path budget; that script
    // deletes it afterwards so it never ships with the release artifact.
    manifest: true,
    rollupOptions: {
      // The studio imports named layout components directly. Drop the AntV
      // registry side effects for unused templates, fonts and network loaders.
      treeshake: { moduleSideEffects: id => !id.includes('/@antv/infographic/esm/') },
      input: {
        main: resolve(import.meta.dirname, 'index.html'),
        'not-found': resolve(import.meta.dirname, '404.html'),
        changelog: resolve(import.meta.dirname, 'changelog/index.html'),
        bench: resolve(import.meta.dirname, 'bench/index.html'),
        leaderboard: resolve(import.meta.dirname, 'leaderboard/index.html'),
        'leaderboard-methodology': resolve(import.meta.dirname, 'leaderboard/methodology/index.html'),
        'leaderboard-faithfulness': resolve(import.meta.dirname, 'leaderboard/faithfulness/index.html'),
        'leaderboard-conciseness': resolve(import.meta.dirname, 'leaderboard/conciseness/index.html'),
        'leaderboard-readability': resolve(import.meta.dirname, 'leaderboard/readability/index.html'),
        'leaderboard-aesthetics': resolve(import.meta.dirname, 'leaderboard/aesthetics/index.html'),
        'leaderboard-text-accuracy': resolve(import.meta.dirname, 'leaderboard/text-accuracy/index.html'),
        'leaderboard-topology': resolve(import.meta.dirname, 'leaderboard/topology/index.html'),
        'leaderboard-instruction-adherence': resolve(import.meta.dirname, 'leaderboard/instruction-adherence/index.html'),
        'leaderboard-scientific-faithfulness': resolve(import.meta.dirname, 'leaderboard/scientific-faithfulness/index.html'),
        'leaderboard-structural-topology': resolve(import.meta.dirname, 'leaderboard/structural-topology/index.html'),
        'leaderboard-text-symbol-accuracy': resolve(import.meta.dirname, 'leaderboard/text-symbol-accuracy/index.html'),
        'leaderboard-quantitative-accuracy': resolve(import.meta.dirname, 'leaderboard/quantitative-accuracy/index.html'),
        'leaderboard-readability-visual-hierarchy': resolve(import.meta.dirname, 'leaderboard/readability-visual-hierarchy/index.html'),
        'leaderboard-information-density': resolve(import.meta.dirname, 'leaderboard/information-density/index.html'),
        'leaderboard-publication-aesthetics': resolve(import.meta.dirname, 'leaderboard/publication-aesthetics/index.html'),
        'leaderboard-edit-target-accuracy': resolve(import.meta.dirname, 'leaderboard/edit-target-accuracy/index.html'),
        'leaderboard-non-target-preservation': resolve(import.meta.dirname, 'leaderboard/non-target-preservation/index.html'),
        'leaderboard-submit-prompt': resolve(import.meta.dirname, 'leaderboard/submit-prompt/index.html'),
        'leaderboard-prompt-admin': resolve(import.meta.dirname, 'leaderboard/admin/prompt-submissions/index.html'),
      },
      output: {
        // The React runtime changes far less often than app code; a separate
        // chunk stays cached across releases and is shared by every entry.
        manualChunks(id) {
          if (/[\\/]node_modules[\\/](?:react|react-dom|scheduler)[\\/]/.test(id)) return 'vendor-react';
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8080',
    },
  },
});
