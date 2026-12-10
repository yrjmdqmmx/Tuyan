import test from 'node:test';
import assert from 'node:assert/strict';
import {
  COLORBLIND_MODES,
  COLORBLIND_MATRICES,
  simulateRgb,
  simulateHex,
  oklabDeltaE,
  auditPaletteColorblind
} from './colorblind.mjs';

test('SVG matrices preserve alpha; simulation decodes and encodes sRGB', () => {
  for (const mode of COLORBLIND_MODES) {
    assert.equal(COLORBLIND_MATRICES[mode].length, 20);
    assert.deepEqual(COLORBLIND_MATRICES[mode].slice(15), [0, 0, 0, 1, 0]);
    assert.deepEqual(simulateRgb([255, 255, 255], mode), [255, 255, 255]);
  }
  assert.equal(simulateHex('#f00', 'protanopia'), '#6d5f00');
  assert.equal(simulateHex('#cde', 'normal'), '#ccddee');
  assert.ok(Math.abs(oklabDeltaE([0, 0, 0], [255, 255, 255]) - 100) < 1e-4);
  assert.throws(() => simulateHex('red', 'normal'));
});
test('audit drops neutral colors, deduplicates, and measures collapse across modes', () => {
  const result = auditPaletteColorblind(['#cc3311', '#669900', '#cccccc', '#669900', '#fff', '#010203']);
  assert.deepEqual(result.sampledColors, ['#cc3311', '#669900']);
  assert.equal(result.status, 'fail');
  assert.ok(
    result.confusablePairs.some(
      (p) => p.cvd === 'deuteranopia' && p.normalDeltaE >= 22 && p.simulatedDeltaE < 10
    )
  );
  assert.equal(auditPaletteColorblind(['#005500', '#0000aa']).status, 'warn');
  assert.equal(auditPaletteColorblind(['#005500', '#0000ff']).status, 'warn');
  assert.equal(auditPaletteColorblind(['#000', '#fff']).status, 'pass');
  assert.equal(auditPaletteColorblind(['#ff0000', '#00ff00']).status, 'pass');
});
