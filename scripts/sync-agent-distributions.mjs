import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { AGENT_SETUP_COMMANDS } from '../apps/web/src/lib/agentAccess.js';
import { TUYAN_MANIFEST } from '../packages/tuyan-knowledge/src/index.js';
import { TUYAN_SKILL_FILES } from '../apps/web/scripts/publish-agent-skills.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [kind, destination, flag] = process.argv.slice(2);
if (!['skill', 'mcp'].includes(kind) || !destination || flag && flag !== '--check') throw new Error('Usage: sync-agent-distributions.mjs skill|mcp <existing-independent-repo> [--check]');
const target = resolve(destination);
if (target === root || target.startsWith(`${root}/`)) throw new Error('Independent distribution must be outside the canonical repository');
const check = flag === '--check';
const files = new Map();
const copy = async (from, to = from) => files.set(to, await readFile(join(root, from)));
const put = (path, value) => files.set(path, Buffer.from(typeof value === 'string' ? value : `${JSON.stringify(value, null, 2)}\n`));
const pkg = JSON.parse(await readFile(join(target, 'package.json'), 'utf8'));
pkg.version = TUYAN_MANIFEST.knowledgeVersion;
pkg.engines = { ...pkg.engines, node: '>=24' };
if (kind === 'mcp') pkg.type ??= 'module';
pkg.scripts ??= {};
pkg.scripts.test = `node scripts/verify-distribution.mjs && ${kind === 'skill' ? 'node --test tuyan-scientific-figure/tests/*.test.mjs' : 'node --test tests/*.test.js packages/tuyan-knowledge/tests/*.test.js'}`;
await copy('scripts/distribution-templates/verify-distribution.mjs', 'scripts/verify-distribution.mjs');

if (kind === 'skill') {
  for (const path of TUYAN_SKILL_FILES) await copy(`skills/tuyan-scientific-figure/${path}`, `tuyan-scientific-figure/${path}`);
  for (const name of ['skill.test.mjs', 'standalone.test.mjs']) await copy(`skills/tuyan-scientific-figure/tests/${name}`, `tuyan-scientific-figure/tests/${name}`);
  const rows = Object.entries(AGENT_SETUP_COMMANDS).map(([client, command]) =>
    '| ' + client + ' | `' + command + '` |').join('\n');
  put('README.md', `# Tuyan scientific figure Skill v2

Plan, draw and review a series of scientific figures in your paper workspace. The Skill uses your agent's local tools and includes the complete **${TUYAN_MANIFEST.knowledgeVersion}** knowledge snapshot. The helpers run offline with Node.js 24+ and need no dependency installation.

## Install in your project

Back up an existing Skill before using the noninteractive installer. The Codex and Claude Code commands also register the public MCP. For the other clients, see the [setup guide](tuyan-scientific-figure/references/client-installation.md) for remote MCP configuration, manual installation, OpenClaw and Hermes.

| Client | One-line setup |
| --- | --- |
${rows}

## From Fig 1 to Fig 3

- **Choose a venue.** Check [v14 rules for 60 venues](tuyan-scientific-figure/references/journal-rules.md). Explore 12 journal style cards with official guideline links, original specimen designs and a DOI index. The cards contain no reproduced paper figures.
- **Keep colors consistent.** [Lock five palette roles](tuyan-scientific-figure/references/semantic-palettes.md), including a zero midpoint and cyclic phase. Select CVD-safe series colors, then reuse the same line styles and markers in every figure.
- **Check the text.** [Draft Chinese and English captions](tuyan-scientific-figure/references/pptx-and-captions.md) and flag conflicting panels, numbers, symbols or units against an SVG and a manuscript excerpt. Unverified details stay marked for the author.
- **Prepare slides.** Follow the editable PPTX guidance to preserve native shapes and text. Keep plots reproducible with source data, code and true SVG. Bind each review to the file you actually inspected.

## Privacy and verification

The local helpers upload nothing. The optional anonymous endpoint at https://tuyansci.cn/mcp serves public resources and one workflow tool with five enum fields. Never send research inputs or project settings. Check your own renderer's permissions and costs separately.

Run **npm test** for offline checks. The [public index](https://tuyansci.cn/.well-known/skills/index.json) lists published files and hashes. The monorepo exporter records source revision and file hashes in distribution.json. Update the whole directory together. See [runtime and palette notices](tuyan-scientific-figure/references/runtime-licenses.txt).

## Acceptance boundary

Codex was the first release's end-to-end acceptance client. The v2 tests cover local helpers and knowledge parity. The setup commands describe compatible interfaces. Confirm native Skill discovery and an MCP resource read in your client before reporting success. No model quality or publisher acceptance is certified.

## Need a visual workbench?

[Open Tuyan](https://tuyansci.cn) for Vector Studio, AntV Infographic Studio, Paper Projects, the live Top-Journal Style Gallery, one-click editable PPTX export and the Scientific Figure Benchmark Arena.
`);
} else {
  await copy('apps/auth-gateway/src/mcp.js', 'src/mcp.js');
  await copy('scripts/distribution-templates/mcp.test.js', 'tests/mcp.test.js');
  for (const directory of ['packages/tuyan-knowledge/src', 'packages/tuyan-knowledge/tests', 'packages/figure-taxonomy/src', 'packages/api/src']) {
    for (const entry of await readdir(join(root, directory), { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.js') || directory === 'packages/api/src' && !entry.name.startsWith('journal-')) continue;
      await copy(`${directory}/${entry.name}`);
    }
  }
  await copy('packages/tuyan-knowledge/package.json');
  await copy('packages/figure-taxonomy/package.json');
  for (const name of ['semantic-palettes', 'caption-consistency', 'workspace-sync', 'publication-palettes']) {
    await copy('packages/api/src/' + name + '.mjs');
  }
  await copy('licenses/SCIENTIFIC_PALETTES_LICENSES.md');
  await copy('packages/figure-taxonomy/THIRD_PARTY_LICENSES.md');
  put('README.md', `# Tuyan anonymous MCP

Knowledge **${TUYAN_MANIFEST.knowledgeVersion}** · anonymous, stateless Streamable HTTP at https://tuyansci.cn/mcp

Read tuyan://manifest for versions and hashes. The only tool, tuyan.get_workflow_bundle, accepts exactly operation, visualCategory, outputFormat, locale and knowledgeMajor (1). It rejects additional fields.

| Public resource | Contents |
| --- | --- |
| tuyan://figures/taxonomy/v1 | Figure types and contracts |
| tuyan://journals/index/v1 | All immutable archives through v14, with sources and applicability |
| tuyan://palettes/semantic/v1 | Five palette roles, journal presets and [license notices](licenses/SCIENTIFIC_PALETTES_LICENSES.md) |
| tuyan://journals/style-cards/v1 | 12 design references with palette IDs, guideline URLs and DOIs |

Historical v1 and evidence-bound v2 artifact schemas remain available. Use the [local Skill](https://github.com/yrjmdqmmx/Tuyan-Skill) for project locks, caption checks and editable slide guidance. Never submit research content, project bindings, credentials or generation requests to MCP.

## Acceptance boundary

Use Node.js 24+, npm ci, npm test and npm start in the server distribution. Local tests exercise public knowledge and the read-only /mcp route. Check hosted availability and client discovery separately. The Tuyan monorepo exporter records the source revision and file hashes in distribution.json.
`);
}
put('package.json', pkg);
put('.github/workflows/verify.yml', `name: Verify Agent distribution\non: [push, pull_request, workflow_dispatch]\npermissions:\n  contents: read\njobs:\n  offline:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n        with:\n          node-version: 24\n${kind === 'mcp' ? '      - run: npm ci\n' : ''}      - run: npm test\n`);
const dirty = execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim().length > 0;
put('distribution.json', {
  sourceRepository: 'https://github.com/yrjmdqmmx/Tuyan',
  sourceRevision: dirty ? null : execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  sourceDirty: dirty, knowledgeVersion: TUYAN_MANIFEST.knowledgeVersion, knowledgeHash: TUYAN_MANIFEST.knowledgeHash,
  taxonomyVersion: TUYAN_MANIFEST.taxonomyVersion, journalVersion: TUYAN_MANIFEST.journalVersion,
  files: Object.fromEntries([...files].map(([path, bytes]) => [path, createHash('sha256').update(bytes).digest('hex')])),
});
for (const [path, bytes] of files) {
  const output = join(target, path);
  if (check) {
    if (!(await readFile(output)).equals(bytes)) throw new Error(`DISTRIBUTION_DRIFT: ${kind}/${path}`);
  } else {
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, bytes);
  }
}
console.log(`${check ? 'Verified' : 'Exported'} ${kind}: ${files.size} files, knowledge ${TUYAN_MANIFEST.knowledgeVersion}`);
