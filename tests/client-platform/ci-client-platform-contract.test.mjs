import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

test('Linux CI explicitly runs retained client-platform checks', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/ci.yml', import.meta.url), 'utf8');
  assert.match(workflow, /name: Run retained client-platform contracts\s+run: node --test tests\/client-platform\/\*\.test\.mjs/);
  assert.doesNotMatch(workflow, /miniprogram|mini-build-budget|@paperbanana\/android|apps\/android|xcodebuild|dotnet build/);
});
