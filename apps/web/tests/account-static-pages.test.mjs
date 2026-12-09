import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { colors, semanticColors } from '../../../packages/design-tokens/src/index.ts';

const read = file => readFileSync(new URL(`../public/account/${file}`, import.meta.url), 'utf8');
const sheets = { 'account.css': read('account.css'), 'watcha-callback.css': read('watcha-callback.css') };
const CSP = `default-src 'none'; script-src 'self'; style-src 'self'; base-uri 'none'; form-action 'none'`;

const luminance = hex => {
  const [r, g, b] = hex.replace('#', '').match(/../g).map(pair => parseInt(pair, 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };
const variables = block => Object.fromEntries([...block.matchAll(/(--[\w-]+)\s*:\s*(#[0-9a-f]{6})\s*;/giu)].map(([, name, value]) => [name, value.toLowerCase()]));
function palettes(css) {
  const light = variables(css.match(/^:root\s*\{([^}]*)\}/mu)[1]);
  const dark = { ...light, ...variables(css.match(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}/u)[1]) };
  return { light, dark };
}

test('account landing and OAuth callback styles leave the legacy blue-violet theme for Warm Paper and forest green', () => {
  for (const [file, css] of Object.entries(sheets)) {
    assert.doesNotMatch(css, /5b5bd6|4848c7|6464e8|f4f5fb|f8f8ff|ececf8|41419a|f5f6f8|172033|64748b|91,\s*91,\s*214|100,\s*96,\s*225/iu, file);
    const { light } = palettes(css);
    // The pages load no app bundle, so they mirror the shared design tokens.
    assert.equal(light['--paper'], colors.paper, file);
    assert.equal(light['--ink'], colors.ink, file);
    assert.equal(light['--sage'], colors.sage, file);
    assert.equal(light['--action'], colors.sage, file);
    assert.equal(light['--action-hover'], semanticColors.sageHover, file);
    assert.match(css, /color-scheme:\s*light dark/u, file);
    assert.match(css, /button:focus-visible[^{]*\{\s*outline:\s*3px solid var\(--sage\)/u, file);
  }
  assert.equal(palettes(sheets['account.css']).light['--ink-muted'], semanticColors.inkMuted);
  assert.equal(palettes(sheets['account.css']).light['--danger-ink'], semanticColors.dangerHover);
  assert.equal(palettes(sheets['account.css']).light['--success-ink'], semanticColors.successInk);
});

test('every text pair on the static pages meets WCAG AA in light and dark schemes', () => {
  const pairs = {
    'account.css': [['--ink', '--surface'], ['--ink', '--paper'], ['--ink-soft', '--surface-muted'], ['--ink-muted', '--surface'], ['--ink-muted', '--paper'], ['--ink-muted', '--surface-muted'],
      ['--action-ink', '--action'], ['--action-ink', '--action-hover'], ['--action-ink', '--action-active'], ['--sage', '--surface'], ['--sage', '--sage-soft'],
      ['--success-ink', '--success-soft'], ['--danger-ink', '--danger-soft']],
    'watcha-callback.css': [['--ink', '--surface'], ['--ink-muted', '--surface'], ['--action-ink', '--action'], ['--action-ink', '--action-hover'], ['--sage', '--surface']],
  };
  for (const [file, list] of Object.entries(pairs)) {
    for (const [scheme, palette] of Object.entries(palettes(sheets[file]))) {
      for (const [text, surface] of list) {
        assert.ok(palette[text] && palette[surface], `${file} ${scheme} declares ${text} and ${surface}`);
        const ratio = contrast(palette[text], palette[surface]);
        assert.ok(ratio >= 4.5, `${file} ${scheme}: ${text} on ${surface} is ${ratio.toFixed(2)}`);
      }
    }
  }
});

test('static pages keep every hook their scripts and tests rely on', () => {
  const hooks = {
    'email-verified.html': ['id="success"', 'id="expired"', 'id="used"', 'id="invalid"', 'id="unavailable"', 'class="hidden"', 'src="./email-verified.js"'],
    'email-verify.html': ['id="confirm-state"', 'id="invalid-state"', 'id="verify-form"', 'id="message"', 'role="status"', 'src="./email-verify.js"'],
    'reset-password.html': ['id="form-state"', 'id="invalid-state"', 'id="success-state"', 'id="reset-form"', 'id="password"', 'id="confirmation"', 'id="message"', 'id="security-note"', 'autocomplete="new-password"', 'src="./reset-password.js"'],
  };
  for (const [file, required] of Object.entries(hooks)) {
    const html = read(file);
    for (const hook of required) assert.ok(html.includes(hook), `${file} keeps ${hook}`);
    assert.match(html, /<link rel="stylesheet" href="\.\/account\.css">/u, file);
    assert.match(html, /<meta name="theme-color" content="#f3f2ee" media="\(prefers-color-scheme: light\)">/u, file);
    assert.doesNotMatch(html, /#f4f5fb/iu, file);
  }
  for (const provider of ['github', 'google', 'wechat', 'watcha']) {
    const file = `${provider}-callback.html`;
    const html = read(file);
    assert.ok(html.includes(`<meta http-equiv="Content-Security-Policy" content="${CSP}">`), `${file} keeps its CSP`);
    assert.match(html, /<p id="message" role="status">/u, file);
    assert.match(html, /<button id="close" type="button">关闭此窗口<\/button>/u, file);
    assert.match(html, new RegExp(`<script src="${provider}-callback\\.js"></script>`, 'u'), file);
    assert.match(html, /<link rel="stylesheet" href="watcha-callback\.css">/u, file);
    // The CSP blocks images and inline styles: the brand mark stays CSS-only.
    assert.match(html, /<span class="brand-mark" aria-hidden="true">图<\/span><span>图研 Tuyan<\/span>/u, file);
    assert.doesNotMatch(html, /<img|style=|<style/iu, file);
  }
});
