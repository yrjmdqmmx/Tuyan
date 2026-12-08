#!/usr/bin/env node
// Post-build bundle budget for the Web client. Run after `vite build`; exits
// non-zero when an entry's static payload or the largest app chunk regresses.
// Sizes use Vite's decimal kB so the numbers match its build report.
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const kB = 1000;

export const BUDGET = Object.freeze({
  // Public entries every visitor downloads before any route-level split.
  entries: ['index.html', 'leaderboard/index.html', 'changelog/index.html'],
  entryJs: { raw: 260 * kB, gzip: 85 * kB },
  entryCss: { raw: 190 * kB, gzip: 36 * kB },
  // Largest lazily loaded application chunk; pdf.js ships its own worker.
  chunk: { raw: 1024 * kB, gzip: 280 * kB },
  chunkExclude: [/^pdf\.worker/],
  // Public pages must not pull the workspace executor into their static graph.
  publicEntries: ['leaderboard/index.html', 'changelog/index.html'],
  publicForbidden: [/^workspaceExecution-/, /^WorkspaceModelPanels-/],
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

const over = (label, size, limit) => [
  ...(size.raw > limit.raw ? [`${label} raw ${size.raw} B > ${limit.raw} B`] : []),
  ...(size.gzip > limit.gzip ? [`${label} gzip ${size.gzip} B > ${limit.gzip} B`] : []),
];

export function checkBundleBudget(dist, budget = BUDGET) {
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
  const assets = path.join(dist, 'assets');
  const chunks = fs.existsSync(assets) ? fs.readdirSync(assets).filter(name => /\.m?js$/.test(name) && !budget.chunkExclude.some(pattern => pattern.test(name))) : [];
  let largest = null;
  for (const name of chunks) {
    const size = measure([path.join(assets, name)]);
    if (!largest || size.raw > largest.raw) largest = { name, ...size };
  }
  if (!largest) failures.push(`no JS chunks found in ${assets}`);
  else failures.push(...over(`largest chunk ${largest.name}`, largest, budget.chunk));
  return { entries, largest, failures };
}

const formatKb = bytes => `${(bytes / kB).toFixed(2)} kB`;

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dist = path.resolve(process.argv[2] || path.join(path.dirname(fileURLToPath(import.meta.url)), '../dist'));
  const { entries, largest, failures } = checkBundleBudget(dist);
  for (const [entry, size] of Object.entries(entries)) {
    console.log(`${entry}: JS ${formatKb(size.js.raw)} (gzip ${formatKb(size.js.gzip)}), CSS ${formatKb(size.css.raw)} (gzip ${formatKb(size.css.gzip)})`);
  }
  if (largest) console.log(`largest chunk ${largest.name}: ${formatKb(largest.raw)} (gzip ${formatKb(largest.gzip)})`);
  if (failures.length) {
    console.error(`Bundle budget exceeded:\n- ${failures.join('\n- ')}`);
    process.exit(1);
  }
  console.log('Bundle budget OK');
}
