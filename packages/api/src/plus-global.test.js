import test from 'node:test';
import assert from 'node:assert/strict';
import { GLOBAL_PAID_TIERS, GLOBAL_PLANS, creemRedirect } from './plus-global.mjs';
import { ENTITLEMENT_TIER_ORDER } from './entitlements.mjs';

test('Global offers keep the entitlement order and carry only USD pricing', () => {
  assert.deepEqual(Object.keys(GLOBAL_PLANS), ENTITLEMENT_TIER_ORDER);
  assert.deepEqual(GLOBAL_PAID_TIERS, ['plus','pro','max','ultra']);
  for (const plan of Object.values(GLOBAL_PLANS)) {
    assert.equal(plan.currency, 'USD');
    assert.equal(plan.autoRenew, plan.sellable);
    assert.equal(Object.hasOwn(plan,'priceFen'),false);
  }
});

test('Creem redirects accept HTTPS origins on the provider domain only', () => {
  assert.equal(creemRedirect('https://CREEM.io'), 'https://creem.io/');
  assert.equal(creemRedirect('https://checkout.creem.io/a?t=v'), 'https://checkout.creem.io/a?t=v');
  for (const input of [null,{},['https://creem.io'],'','/pay','//creem.io','javascript:alert(1)',
    'http://creem.io','https://creem.io.evil.test','https://notcreem.io','https://.creem.io',
    'https://u@creem.io','https://:p@creem.io','https://creem.io@evil.test']) assert.equal(creemRedirect(input),null);
});
