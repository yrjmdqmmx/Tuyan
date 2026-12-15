#!/usr/bin/env node
// Post-build bundle budget for the Web client. Run after `vite build`; exits
// non-zero when an entry's static payload, a first-screen critical path or
// the largest app chunk regresses. Sizes use Vite's decimal kB so the numbers
// match its build report.
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const kB = 1000;

export const MANIFEST_DIR = '.vite';
export const MANIFEST_FILE = path.join(MANIFEST_DIR, 'manifest.json');

export const BUDGET = Object.freeze({
  // Public entries every visitor downloads before any route-level split.
  entries: ['index.html', 'leaderboard/index.html', 'changelog/index.html'],
  entryJs: { raw: 260 * kB, gzip: 85 * kB },
  // Ratchet ~3% above UI batch 6 (2026-12-09): only tokens, controls, focus,
  // recovery and the shared base stay global (17.52 kB, gzip 4.72 kB).
  entryCss: { raw: 18.1 * kB, gzip: 4.9 * kB },
  // Largest lazily loaded application chunk; pdf.js ships its own worker.
  chunk: { raw: 1024 * kB, gzip: 280 * kB },
  chunkExclude: [/^pdf\.worker/],
  // Public pages must not pull the workspace executor into their static graph.
  publicEntries: ['leaderboard/index.html', 'changelog/index.html'],
  publicForbidden: [/^workspaceExecution-/, /^WorkspaceModelPanels-/],
  // Real first screens: the HTML entry plus the lazy chunks it always awaits
  // before anything is usable, each closed over static imports from Vite's
  // manifest. Limits are a ratchet ~3% above the measured size (2026-12-09,
  // UI batch 6: page, dialog and feature styles left the global sheet and load
  // with the modules that render them, taking ~104 kB off workspace CSS and
  // ~111 kB off leaderboard CSS); lower them whenever a later batch shrinks
  // the path.
  //
  // JS limits: ~4% above Phase 1A (2026-12-09). Journal rules, the executor,
  // the model catalog, model audit, thinking settings, reference upload policy
  // and TokenDance recovery left the first screen: workspace JS 1743.55 ->
  // 750.00 kB (gzip 515.30 -> 250.34 kB); leaderboard JS 963.78 kB (gzip
  // 276.50 kB) through the shared WorkspaceRoot.
  //
  // The leaderboard screen is WorkspaceRoot plus the lazy WorkspaceLeaderboard
  // chunk, whose static closure holds the ranking itself (BenchmarkPage,
  // Pareto, filters, methodology) and the session provider. If
  // WorkspaceLeaderboard starts awaiting another lazy chunk before the ranking
  // renders, name that chunk here.
  criticalPaths: Object.freeze({
    workspace: Object.freeze({
      html: 'index.html',
      chunks: ['WorkspaceRoot', 'WorkspaceHost'],
      js: { raw: 780 * kB, gzip: 260 * kB },
      css: { raw: 129 * kB, gzip: 28.3 * kB },
    }),
    leaderboard: Object.freeze({
      html: 'leaderboard/index.html',
      chunks: ['WorkspaceRoot', 'WorkspaceLeaderboard'],
      js: { raw: 1002 * kB, gzip: 287 * kB },
      css: { raw: 199 * kB, gzip: 39.7 * kB },
    }),
  }),
});

const assetFile = (dist, url) => {
  const index = url.lastIndexOf('/assets/');
  return index < 0 ? null : path.join(dist, 'assets', url.slice(index + '/assets/'.length).split(/[?#]/)[0]);
};

/** Script, modulepreload and stylesheet assets referenced by one HTML file. */
export function htmlAssets(dist, html) {
  const js = new Set();
  const css = new Set();
  for (const [tag] of html.matchAll(/<(?:script|link)\b[^>]*>/g)) {
    const url = tag.match(/\b(?:src|href)="([^"]+)"/)?.[1];
    const file = url && assetFile(dist, url);
    if (!file) continue;
    if (/\.m?js$/.test(file) && (/^<script/.test(tag) || /rel="modulepreload"/.test(tag))) js.add(file);
    else if (/\.css$/.test(file) && /rel="stylesheet"/.test(tag)) css.add(file);
  }
  return { js, css };
}

/** Relative modules a chunk imports statically (`import()` is excluded). */
export function staticImports(code) {
  return [...code.matchAll(/\b(?:import|export)\s*(?:[^'"();]*?\bfrom\s*)?["'](\.{1,2}\/[^"']+\.m?js)["']/g)].map(match => match[1]);
}

/** Entry JS closed over static imports, so unlisted preloads still count. */
export function staticClosure(roots) {
  const seen = new Set();
  const queue = [...roots];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file) || !fs.existsSync(file)) continue;
    seen.add(file);
    for (const spec of staticImports(fs.readFileSync(file, 'utf8'))) queue.push(path.resolve(path.dirname(file), spec));
  }
  return seen;
}

export function measure(files) {
  let raw = 0;
  let gzip = 0;
  for (const file of files) {
    const data = fs.readFileSync(file);
    raw += data.length;
    gzip += gzipSync(data).length;
  }
  return { raw, gzip };
}

/** Vite's build manifest, or null when the build did not emit one. */
export function readViteManifest(dist) {
  const file = path.join(dist, MANIFEST_FILE);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

/**
 * The manifest only feeds this check. The release artifact uploads hidden
 * files (for `.well-known`), so the CLI removes `.vite` once it has been read.
 */
export function removeViteManifest(dist) {
  fs.rmSync(path.join(dist, MANIFEST_DIR), { recursive: true, force: true });
}

/**
 * JS and CSS a first screen needs: the HTML's own scripts and stylesheets
 * plus the named lazy chunks, each closed over the manifest's static imports
 * (and over parsed static imports, in case a chunk is missing from it).
 */
export function criticalPathFiles(distDir, manifest, { html, chunks }) {
  const dist = path.resolve(distDir);
  const failures = [];
  const js = new Set();
  const css = new Set();
  const htmlFile = path.join(dist, html);
  if (!fs.existsSync(htmlFile)) return { js, css, failures: [`${html} is missing from ${dist}`] };
  const roots = htmlAssets(dist, fs.readFileSync(htmlFile, 'utf8'));
  for (const file of roots.css) css.add(file);

  const entries = Object.entries(manifest);
  const byFile = new Map(entries.map(([key, chunk]) => [path.join(dist, chunk.file), key]));
  const queue = [];
  for (const file of roots.js) {
    js.add(file);
    if (byFile.has(file)) queue.push(byFile.get(file));
  }
  for (const name of chunks) {
    const keys = entries.filter(([, chunk]) => chunk.name === name && /\.m?js$/.test(chunk.file)).map(([key]) => key);
    if (keys.length !== 1) failures.push(`${html} critical chunk ${name} ${keys.length ? `is ambiguous (${keys.join(', ')})` : 'is missing from the manifest'}`);
    else queue.push(keys[0]);
  }
  const seen = new Set();
  while (queue.length) {
    const key = queue.pop();
    if (seen.has(key) || !manifest[key]) continue;
    seen.add(key);
    const chunk = manifest[key];
    js.add(path.join(dist, chunk.file));
    for (const file of chunk.css || []) css.add(path.join(dist, file));
    queue.push(...(chunk.imports || []));
  }
  for (const file of staticClosure(js)) js.add(file);
  for (const file of [...js, ...css]) if (!fs.existsSync(file)) failures.push(`${html} critical file ${path.relative(dist, file)} is missing`);
  return { js: new Set([...js].filter(file => fs.existsSync(file))), css: new Set([...css].filter(file => fs.existsSync(file))), failures };
}

const over = (label, size, limit) => [
  ...(size.raw > limit.raw ? [`${label} raw ${size.raw} B > ${limit.raw} B`] : []),
  ...(size.gzip > limit.gzip ? [`${label} gzip ${size.gzip} B > ${limit.gzip} B`] : []),
];

export function checkBundleBudget(distDir, budget = BUDGET) {
  const dist = path.resolve(distDir);
  const failures = [];
  const entries = {};
  for (const entry of budget.entries) {
    const htmlFile = path.join(dist, entry);
    if (!fs.existsSync(htmlFile)) { failures.push(`${entry} is missing from ${dist}`); continue; }
    const { js, css } = htmlAssets(dist, fs.readFileSync(htmlFile, 'utf8'));
    const closure = staticClosure(js);
    const names = [...closure].map(file => path.basename(file));
    entries[entry] = { js: measure(closure), css: measure(css), files: names };
    failures.push(...over(`${entry} static JS`, entries[entry].js, budget.entryJs), ...over(`${entry} CSS`, entries[entry].css, budget.entryCss));
    if (budget.publicEntries.includes(entry)) {
      for (const name of names.filter(item => budget.publicForbidden.some(pattern => pattern.test(item)))) failures.push(`${entry} statically loads ${name}`);
    }
  }

  const criticalPaths = {};
  const paths = Object.entries(budget.criticalPaths || {});
  const manifest = paths.length ? readViteManifest(dist) : null;
  if (paths.length && !manifest) failures.push(`${MANIFEST_FILE} is missing from ${dist}; enable build.manifest`);
  else {
    for (const [name, spec] of paths) {
      const files = criticalPathFiles(dist, manifest, spec);
      const js = measure(files.js);
      const css = measure(files.css);
      criticalPaths[name] = {
        js, css, total: { raw: js.raw + css.raw, gzip: js.gzip + css.gzip },
        files: [...files.js, ...files.css].map(file => path.basename(file)).sort(),
      };
      if (name === 'workspace') {
        for (const file of criticalPaths[name].files) {
          if (/^(?:MultiPanelComposerDialog|TabularColumnMapper|DslRecompilePanel|AiPatchPreviewCard|figure-p2|figureP2Request|WorkspacePanelComposer|WorkspaceTablePlot)-/.test(file))
            failures.push('critical path workspace statically loads ' + file);
        }
      }
      failures.push(...files.failures, ...over(`critical path ${name} JS`, js, spec.js), ...over(`critical path ${name} CSS`, css, spec.css));
    }
  }

  const assets = path.join(dist, 'assets');
  const chunks = fs.existsSync(assets) ? fs.readdirSync(assets).filter(name => /\.m?js$/.test(name) && !budget.chunkExclude.some(pattern => pattern.test(name))).sort() : [];
  let largest = null;
  for (const name of chunks) {
    const size = measure([path.join(assets, name)]);
    if (!largest || size.raw > largest.raw) largest = { name, ...size };
    failures.push(...over(`chunk ${name}`, size, budget.chunk));
  }
  if (!largest) failures.push(`no JS chunks found in ${assets}`);
  return { entries, criticalPaths, largest, failures };
}

const formatKb = bytes => `${(bytes / kB).toFixed(2)} kB`;
const formatSize = (size, limit) => `${formatKb(size.raw)} (gzip ${formatKb(size.gzip)})${limit ? ` / limit ${formatKb(limit.raw)} (gzip ${formatKb(limit.gzip)})` : ''}`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '../dist'));
  let result;
  try { result = checkBundleBudget(dist); } finally { removeViteManifest(dist); }
  const { entries, criticalPaths, largest, failures } = result;
  for (const [entry, size] of Object.entries(entries)) {
    console.log(`${entry}: JS ${formatKb(size.js.raw)} (gzip ${formatKb(size.js.gzip)}), CSS ${formatKb(size.css.raw)} (gzip ${formatKb(size.css.gzip)})`);
  }
  for (const [name, size] of Object.entries(criticalPaths)) {
    const limit = BUDGET.criticalPaths[name];
    console.log(`critical path ${name} (${size.files.length} files): JS ${formatSize(size.js, limit.js)}, CSS ${formatSize(size.css, limit.css)}, total ${formatSize(size.total)}`);
  }
  if (largest) console.log(`largest chunk ${largest.name}: ${formatKb(largest.raw)} (gzip ${formatKb(largest.gzip)})`);
  if (failures.length) {
    console.error(`Bundle budget exceeded:\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
  console.log('Bundle budget OK');
}
