import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign, verify, createCipheriv, randomBytes } from 'node:crypto';
import { AlipaySdk } from 'alipay-sdk';
import { memoryDb } from '../../../test-support/memory-db.mjs';
import { SUBSCRIPTION_PLANS } from '../../../packages/api/src/plus.mjs';
import { createAlipayProvider } from '../src/payments/alipay-provider.js';
import { createWechatpayProvider } from '../src/payments/wechatpay-provider.js';
import { createOrderService } from '../src/payments/orders.js';
import { createPlusStore } from '../src/plus-store.js';
import { ensurePlusIndexes } from '../src/plus-indexes.js';
import { loadPlusConfig } from '../src/plus-config.js';
import { directConfig } from '../src/payments/config.js';
import { createPlusService } from '../src/plus-service.js';
import { createPlusRouter } from '../src/plus-router.js';
import { TERMS_VERSION, RETURN_URL, notifyUrl } from '../src/payments/common.js';
import { once } from 'node:events';
import express from 'express';

const pair = () =>
  generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });
const merchant = pair(),
  platform = pair(),
  rsa = (message) => sign('RSA-SHA256', Buffer.from(message), platform.privateKey).toString('base64');
const id = 'PUB_KEY_ID_1234567890',
  wx = {
    serial: 'AB'.repeat(20),
    mchid: '1234567890',
    appId: 'wx' + 'a'.repeat(16),
    privateKey: merchant.privateKey,
    certs: { [id]: platform.publicKey },
    apiV3Key: randomBytes(16).toString('hex'),
    jsapi: true,
    notifyUrl: notifyUrl('wechatpay'),
  };
const ali = {
  appId: '1'.repeat(16),
  sellerId: '2'.repeat(16),
  privateKey: merchant.privateKey,
  publicKey: platform.publicKey,
  notifyUrl: notifyUrl('alipay'),
  returnUrl: RETURN_URL,
};
const config = {
  enabled: true,
  adminOnly: false,
  environment: 'live',
  enabledProviders: ['alipay', 'wechatpay'],
  direct: { alipay: ali, wechatpay: wx },
  newPurchasesEnabled: true,
};
const input = (planId, tradeType) => ({
  planId,
  tradeType,
  provider: tradeType.startsWith('alipay') ? 'alipay' : 'wechatpay',
  acceptedTermsVersion: TERMS_VERSION,
  idempotencyKey: 'intent-' + planId,
});
const wxHeaders = (body, time = Math.floor(Date.now() / 1000), serial = id) => ({
  'wechatpay-serial': serial,
  'wechatpay-nonce': 'nonce',
  'wechatpay-timestamp': String(time),
  'wechatpay-signature': rsa(time + '\nnonce\n' + body + '\n'),
});
const wxNotify = (payment, eventId = 'notify') => {
  const nonce = '123456789012',
    aad = 'transaction',
    cipher = createCipheriv('aes-256-gcm', wx.apiV3Key, nonce);
  cipher.setAAD(Buffer.from(aad));
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(payment)),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64');
  return Buffer.from(
    JSON.stringify({
      id: eventId,
      event_type: 'TRANSACTION.SUCCESS',
      resource: { algorithm: 'AEAD_AES_256_GCM', associated_data: aad, nonce, ciphertext },
    }),
  );
};
function aliNotify(payment) {
  const signature = rsa(
    Object.keys(payment)
      .sort()
      .map((k) => k + '=' + payment[k])
      .join('&'),
  );
  return Buffer.from(new URLSearchParams({ ...payment, sign_type: 'RSA2', sign: signature }).toString());
}
function fixture(now = Date.now) {
  const db = memoryDb({
    user: [{ _id: 'buyer' }],
    account: [{ providerId: 'wechat', userId: 'buyer', accountId: wx.appId + ':openid' }],
  });
  let response,
    requests = 0,
    inside = false;
  const sdk = new AlipaySdk({
    appId: ali.appId,
    privateKey: merchant.privateKey,
    keyType: 'PKCS8',
    alipayPublicKey: platform.publicKey,
  });
  sdk.exec = async (method, params, options) => {
    assert.equal(inside, false);
    assert.equal(options.validateSign, true);
    requests++;
    if (method === 'alipay.trade.refund')
      return { ...response, fund_change: 'Y', refund_fee: params.bizContent.refund_amount };
    assert.equal(method, 'alipay.trade.query');
    return response;
  };
  const adapter = async (req) => {
    requests++;
    assert.equal(inside, false);
    assert.match(req.headers.get('Authorization'), /^WECHATPAY2-SHA256-RSA2048 /);
    const data = JSON.parse(req.data || '{}');
    let result = response;
    if (req.url.endsWith('/native')) result = { code_url: 'weixin://wxpay/bizpayurl?pr=qr' };
    if (req.url.endsWith('/jsapi')) {
      assert.equal(data.payer.openid, 'openid');
      result = { prepay_id: 'prepay' };
    }
    if (req.url.endsWith('/refunds')) result = { ...data, status: 'SUCCESS', refund_id: 'refunded' };
    const body = JSON.stringify(result);
    return { data: body, status: 200, headers: wxHeaders(body), config: req };
  };
  const providers = { alipay: createAlipayProvider(ali, sdk), wechatpay: createWechatpayProvider(wx, { adapter }) };
  const transaction = async (user, work) => {
    inside = true;
    try {
      return await work(db);
    } finally {
      inside = false;
    }
  };
  const service = createOrderService({ db, config, providers, transaction, now });
  const store = createPlusStore({ db, namespace: 'direct:live:v1', assertActive: async () => {}, now });
  return { db, service, store, providers, sdk, response: (data) => (response = data), requests: () => requests };
}

async function refundFixture(type = 'alipay_page') {
  const now = Date.now();
  const f = fixture(() => now);
  await ensurePlusIndexes(f.db);
  const pay = async (planId) => {
    const { orderId } = await f.service.create('buyer', input(planId, type));
    const amount = SUBSCRIPTION_PLANS[planId].priceFen;
    const data = {
      out_trade_no: orderId,
      trade_no: 'trade_' + planId,
      total_amount: (amount / 100).toFixed(2),
      code: '10000',
      trade_status: 'TRADE_SUCCESS',
    };
    f.response(
      type === 'alipay_page'
        ? data
        : {
            mchid: wx.mchid,
            appid: wx.appId,
            trade_state: 'SUCCESS',
            out_trade_no: orderId,
            transaction_id: data.trade_no,
            amount: { total: amount, currency: 'CNY' },
          },
    );
    await f.service.sync('buyer', orderId);
    return data;
  };
  const paid = await pay('plus');
  await f.store.requestRefund('buyer');
  const args = { userId: 'buyer', orderId: paid.out_trade_no, actor: 'auditor', evidenceId: 'evidence' };
  const preview = () => f.service.refund(args);
  const apply = async (approval) =>
    f.service.refund({
      ...args,
      apply: true,
      confirmMoneyTransfer: true,
      approval: approval ?? (await preview()).approval,
    });
  const row = () => f.db.collection('plusRefunds').findOne({ orderId: args.orderId });
  const refundId = (await row()).refundId;
  const stuck = () => f.db.collection('plusRefunds').updateOne({ _id: refundId }, { $set: { status: 'submitting' } });
  return { ...f, pay, paid, args, preview, apply, row, stuck, refundId };
}

const denied = {
  code: '40004',
  msg: 'Business Failed',
  sub_code: 'ACQ.SELLER_BALANCE_NOT_ENOUGH',
  sub_msg: '卖家余额不足',
  refund_fee: '0.00',
  send_back_fee: '0.00',
};
test('Alipay zero-fund rejection is audited, safe for admins and requires a fresh approval of the same refund', async () => {
  const f = await refundFixture();
  const attempts = [];
  f.sdk.exec = async (method, { bizContent }, options) => {
    assert.equal(options.validateSign, true);
    assert.equal(method, 'alipay.trade.refund');
    attempts.push(bizContent.out_request_no);
    return attempts.length === 1
      ? { ...denied, sub_msg: '卖家余额不足 private upstream text' }
      : { ...f.paid, fund_change: 'Y', refund_fee: bizContent.refund_amount };
  };
  const first = await f.preview();
  const app = express();
  const auth = { optionalSession: async () => ({ user: { id: 'auditor' } }), plusOrders: f.service };
  app.use(
    '/api/plus',
    createPlusRouter({ auth, config, service: createPlusService({ config, store: f.store }), isAllowed: () => true }),
  );
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const res = await fetch('http://127.0.0.1:' + server.address().port + '/api/plus/admin/refunds/approve', {
      method: 'POST',
      headers: { 'X-Workspace-Account': 'auditor', 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...f.args, apply: true, confirmMoneyTransfer: true, approval: first.approval }),
    });
    assert.equal(res.status, 409);
    assert.deepEqual(await res.json(), {
      code: 'PLUS_REFUND_PROVIDER_REJECTED',
      error: denied.sub_msg,
      providerSubCode: denied.sub_code,
      providerSubMsg: denied.sub_msg,
    });
  } finally {
    server.close();
  }
  const row = await f.row();
  assert.equal(row.status, 'requested');
  assert.equal(row.lastErrorCode, denied.sub_code);
  assert.equal(row.lastErrorMessage, denied.sub_msg);
  assert.ok(row.lastRejectedAt);
  const audit = await f.db.collection('plusOpsAudit').findOne({ action: 'refund_rejected', refundId: f.refundId });
  assert.equal(audit.lastErrorCode, denied.sub_code);
  assert.doesNotMatch(JSON.stringify([audit, row]), /private upstream/);
  assert.equal((await f.store.summary('buyer')).status, 'refund_requested');
  await assert.rejects(f.apply(first.approval), { code: 'PLUS_REFUND_APPROVAL_REQUIRED' });
  assert.equal((await f.apply()).status, 'refunded');
  assert.deepEqual(attempts, [f.refundId, f.refundId]);
});

test('unexpected or contradictory Alipay rejections and transport errors remain locked', async () => {
  for (const response of [
    new Error('timeout'),
    new Error('invalid signature'),
    { code: '20000' },
    { ...denied, refund_fee: '39.00' },
    { ...denied, fund_change: 'Y' },
    { ...denied, send_back_fee: '1.00' },
    { ...denied, sub_code: 'ACQ.DISCORDANT_REPEAT_REQUEST' },
  ]) {
    const f = await refundFixture();
    f.sdk.exec = async () => {
      if (response instanceof Error) throw response;
      return response;
    };
    await assert.rejects(f.apply(), { code: 'PLUS_REFUND_PENDING', status: 409 });
    assert.equal((await f.row()).status, 'submitting');
    assert.equal(await f.db.collection('plusOpsAudit').countDocuments({ action: 'refund_rejected' }), 0);
  }
});

const emptyAlipayQuery = { code: '10000', msg: 'Success', traceId: '...' };
test('signed empty Alipay refund query respects indexing lag and validates every supplied identifier', async (t) => {
  const f = await refundFixture();
  const order = await f.db.collection('plusOrders').findOne({ _id: f.args.orderId });
  const row = await f.row();
  const now = Date.now();
  t.mock.method(Date, 'now', () => now);
  let response = emptyAlipayQuery;
  f.sdk.exec = async (method, { bizContent }, options) => {
    assert.equal(method, 'alipay.trade.fastpay.refund.query');
    assert.equal(options.validateSign, true);
    assert.deepEqual(bizContent, {
      out_trade_no: order.orderId,
      trade_no: order.providerTradeNo,
      out_request_no: row.refundId,
    });
    return response;
  };
  const query = (age = 10_000) => f.providers.alipay.queryRefund(order, { ...row, approvedAt: now - age });
  await assert.rejects(query(9_999), { code: 'PLUS_INVALID_PAYMENT' });
  assert.deepEqual(await query(), { notFound: true });
  const ids = { out_trade_no: order.orderId, trade_no: order.providerTradeNo, out_request_no: row.refundId };
  for (const key of Object.keys(ids)) {
    response = { ...emptyAlipayQuery, [key]: ids[key] };
    assert.deepEqual(await query(), { notFound: true });
    response = { ...emptyAlipayQuery, [key]: 'wrong' };
    await assert.rejects(query(), { code: 'PLUS_INVALID_PAYMENT' });
    response = { ...emptyAlipayQuery, ...ids, refund_status: 'REFUND_SUCCESS', refund_amount: '39.00' };
    delete response[key];
    await assert.rejects(query(), { code: 'PLUS_INVALID_PAYMENT' });
  }
  for (const field of [
    { total_amount: '0.01' }, { sub_code: 'UNKNOWN' }, { refund_amount: '39.00' },
    { refund_status: 'REFUND_SUCCESS' }, { gmt_refund_pay: '2026-12-25 12:00:00' }, { fund_change: 'Y' },
  ]) {
    response = { ...emptyAlipayQuery, ...field };
    await assert.rejects(query(), { code: 'PLUS_INVALID_PAYMENT' });
  }
});

for (const mode of ['completed', 'absent', 'zero', 'rejected', 'empty', 'mismatch', 'wrong-id', 'timeout']) {
  test('Alipay locked recovery queries before money movement: ' + mode, async () => {
    const f = await refundFixture();
    await f.stuck();
    let queries = 0,
      sends = 0;
    f.sdk.exec = async (method, { bizContent }, options) => {
      assert.equal(options.validateSign, true);
      assert.equal(bizContent.out_request_no, f.refundId);
      assert.equal(bizContent.trade_no, f.paid.trade_no);
      assert.equal(bizContent.out_trade_no, f.args.orderId);
      if (method === 'alipay.trade.refund') {
        sends++;
        assert.equal(queries, 1);
        return mode === 'rejected' ? denied : { ...f.paid, fund_change: 'Y', refund_fee: bizContent.refund_amount };
      }
      assert.equal(method, 'alipay.trade.fastpay.refund.query');
      queries++;
      if (mode === 'timeout') throw Error('timeout');
      if (mode === 'absent' || mode === 'zero')
        return { ...f.paid, out_request_no: f.refundId, ...(mode === 'zero' ? { refund_amount: '0.00' } : {}) };
      if (mode === 'rejected') return { code: '40004', sub_code: 'ACQ.REFUND_NOT_EXIST' };
      if (mode === 'empty') return emptyAlipayQuery;
      return {
        ...f.paid,
        refund_status: 'REFUND_SUCCESS',
        refund_amount: mode === 'mismatch' ? '0.01' : '39.00',
        out_request_no: mode === 'wrong-id' ? 'other' : f.refundId,
      };
    };
    const preview = await f.preview();
    assert.equal(preview.recovery, 'query_before_retry');
    assert.equal(queries + sends, 0);
    if (['completed', 'absent', 'zero', 'empty'].includes(mode)) {
      assert.equal((await f.apply(preview.approval)).status, 'refunded');
      assert.equal((await f.store.summary('buyer')).status, 'refunded');
      assert.equal((await f.service.detail('buyer', f.args.orderId)).status, 'refunded');
    } else if (mode === 'rejected') {
      await assert.rejects(f.apply(preview.approval), {
        code: 'PLUS_REFUND_PROVIDER_REJECTED',
        definiteRejection: true,
        providerSubCode: denied.sub_code,
        providerSubMsg: denied.sub_msg,
        status: 409,
      });
      assert.equal((await f.row()).status, 'requested');
    } else {
      await assert.rejects(f.apply(preview.approval), { code: 'PLUS_REFUND_PENDING' });
      assert.equal((await f.row()).status, 'submitting');
    }
    assert.equal(queries, 1);
    assert.equal(sends, ['absent', 'zero', 'empty', 'rejected'].includes(mode) ? 1 : 0);
  });
}

test('a second recovery cannot race the owner of an in-flight query or submission', async () => {
  const f = await refundFixture();
  await f.stuck();
  const started = Promise.withResolvers(),
    proceed = Promise.withResolvers();
  let calls = 0;
  f.providers.alipay.queryRefund = async () => {
    calls++;
    started.resolve();
    await proceed.promise;
    return { notFound: true };
  };
  const attempt = f.apply();
  await started.promise;
  await assert.rejects(f.apply(), { code: 'PLUS_REFUND_PENDING' });
  proceed.resolve();
  assert.equal((await attempt).status, 'refunded');
  assert.equal(calls, 1);
});

test('only verified WeChat business errors can roll back a refund', async () => {
  for (const [status, code, badSignature] of [
    [403, 'NOT_ENOUGH'],
    [400, 'INVALID_REQUEST'],
    [404, 'RESOURCE_NOT_EXISTS'],
    [500, 'NOT_ENOUGH'],
    [400, 'SYSTEM_ERROR'],
    [403, 'NOT_ENOUGH', true],
  ]) {
    const f = await refundFixture('wechat_native');
    f.providers.wechatpay = createWechatpayProvider(wx, {
      adapter: async (req) => {
        assert.equal(req.method, 'post');
        assert.equal(JSON.parse(req.data).out_refund_no, f.refundId);
        const data = JSON.stringify({ code, message: 'private upstream text' });
        return { data, status, headers: wxHeaders(badSignature ? 'invalid' : data), config: req };
      },
    });
    const rejected = status < 500 && code !== 'SYSTEM_ERROR' && !badSignature;
    await assert.rejects(
      f.apply(),
      rejected
        ? { code: 'PLUS_REFUND_PROVIDER_REJECTED', providerSubCode: code, definiteRejection: true }
        : { code: 'PLUS_REFUND_PENDING' },
    );
    assert.equal((await f.row()).status, rejected ? 'requested' : 'submitting');
  }
});

for (const mode of ['PROCESSING', 'SUCCESS', 'CLOSED', 'ABNORMAL', 'missing', 'bad-signature', 'mismatch']) {
  test('WeChat locked recovery ' + mode, async () => {
    const f = await refundFixture('wechat_native');
    await f.stuck();
    let status = mode;
    const calls = [];
    f.providers.wechatpay = createWechatpayProvider(wx, {
      adapter: async (req) => {
        calls.push(req.method);
        const get = req.method === 'get',
          missing = get && ['missing', 'bad-signature'].includes(status);
        if (get) assert.equal(req.url, '/v3/refund/domestic/refunds/' + f.refundId);
        else assert.equal(JSON.parse(req.data).out_refund_no, f.refundId);
        const data = JSON.stringify(
          missing
            ? { code: 'RESOURCE_NOT_EXISTS' }
            : {
                transaction_id: f.paid.trade_no,
                out_trade_no: f.args.orderId,
                out_refund_no: f.refundId,
                refund_id: 'wx-refund',
                amount: { refund: status === 'mismatch' ? 1 : 3900, total: 3900, currency: 'CNY' },
                status: get && status !== 'mismatch' ? status : 'SUCCESS',
              },
        );
        return {
          data,
          status: missing ? 404 : 200,
          headers: wxHeaders(status === 'bad-signature' ? 'bad' : data),
          config: req,
        };
      },
    });
    if (mode === 'PROCESSING') {
      assert.equal((await f.apply()).status, 'processing');
      assert.equal((await f.row()).status, 'processing');
      status = 'missing';
      await assert.rejects(f.apply(), { code: 'PLUS_REFUND_PENDING' });
      assert.equal((await f.row()).status, 'processing');
      status = 'SUCCESS';
    }
    if (['PROCESSING', 'SUCCESS', 'missing'].includes(mode)) {
      assert.equal((await f.apply()).status, 'refunded');
      assert.equal((await f.store.summary('buyer')).status, 'refunded');
    } else {
      await assert.rejects(f.apply(), { code: 'PLUS_REFUND_PENDING' });
      assert.equal((await f.row()).status, 'submitting');
    }
    assert.deepEqual(
      calls,
      mode === 'PROCESSING' ? ['get', 'get', 'get'] : mode === 'missing' ? ['get', 'post'] : ['get'],
    );
  });
}

test('a settled direct refund allows same-second upgrade, preserving both indexed periods and ledger entries', async () => {
  const f = await refundFixture(),
    plus = createPlusService({ config, store: f.store });
  const old = await f.store.summary('buyer');
  const blocked = async () => {
    assert.equal((await plus.check('buyer')).purchaseBlocked, true);
    await assert.rejects(f.service.create('buyer', input('pro', 'alipay_page')), { code: 'PLUS_OVERLAPPING_PERIOD' });
  };
  await blocked();
  await f.apply();
  const cycle = f.db.collection('plusCycles');
  for (const invalid of [
    { held: 1 },
    { available: 1 },
    { status: 'review_required' },
    { status: 'suspended' },
    { status: 'active' },
  ]) {
    await cycle.updateOne({ _id: old.cycleId }, { $set: invalid });
    await blocked();
    await cycle.updateOne({ _id: old.cycleId }, { $set: { status: 'refunded', held: 0, available: 0 } });
  }
  assert.equal((await plus.check('buyer')).purchaseBlocked, false);
  const next = await f.service.create('buyer', input('pro', 'alipay_page'));
  assert.equal((await plus.check('buyer')).purchaseBlocked, true);
  await assert.rejects(f.service.create('buyer', input('max', 'alipay_page')), { code: 'PLUS_PENDING_ORDER_CONFLICT' });
  await f.pay('pro');
  const current = await f.store.summary('buyer');
  assert.equal(current.status, 'active');
  assert.equal(current.planId, 'pro');
  assert.equal(current.available, SUBSCRIPTION_PLANS.pro.credits);
  assert.equal((await f.service.detail('buyer', next.orderId)).fulfilledCycleId, current.cycleId);
  assert.equal((await cycle.findOne({ _id: old.cycleId })).status, 'refunded');
  assert.ok(current.startsAt < old.expiresAt);
  assert.equal(await cycle.countDocuments({ status: 'active' }), 1);
  assert.equal(await f.db.collection('plusLedger').countDocuments({ kind: 'grant' }), 2);
  assert.equal(await f.db.collection('plusLedger').countDocuments({ kind: 'expired' }), 0);
});
test('guest catalog cannot purchase, inspect or execute; private order reads still require a session', async () => {
  const app = express(),
    service = createPlusService({ config });
  app.use('/api/plus', createPlusRouter({ auth: { optionalSession: async () => null }, service, config }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/api/plus/';
    const r = await fetch(url + 'catalog');
    assert.equal(r.status, 200);
    const { capabilities, plans } = await r.json();
    assert.equal(capabilities.canView, true);
    assert.equal(capabilities.canPurchase || capabilities.canInspectAdmin || capabilities.canExecute, false);
    assert.deepEqual(
      Object.keys(plans).filter((k) => plans[k].sellable),
      ['plus', 'pro', 'max', 'ultra'],
    );
    assert.equal((await fetch(url + 'orders')).status, 401);
  } finally {
    server.close();
  }
});

for (const [tier, type] of [
  ['plus', 'alipay_page'],
  ['pro', 'alipay_wap'],
  ['max', 'wechat_native'],
  ['ultra', 'wechat_jsapi'],
]) {
  test(type + ' signed webhook, duplicates, exact grant, sync and refund', async () => {
    const { db, service, store, providers, response, requests } = fixture(),
      args = input(tier, type),
      plan = SUBSCRIPTION_PLANS[tier];
    await assert.rejects(service.create('buyer', { ...args, acceptedTermsVersion: null }), /TERMS/);
    const order = await service.create('buyer', args);
    const retry = await service.create('buyer', { ...args, idempotencyKey: 'different-intent' });
    assert.equal(order.orderId, retry.orderId);
    const isAli = args.provider === 'alipay';
    assert.equal(requests(), isAli ? 0 : 1);
    const trade = 'trade_' + tier;
    let notify;
    if (isAli) {
      const url = new URL(order.checkoutPayload.payUrl);
      assert.equal(
        url.searchParams.get('method'),
        type === 'alipay_page' ? 'alipay.trade.page.pay' : 'alipay.trade.wap.pay',
      );
      assert.equal(url.searchParams.get('notify_url'), ali.notifyUrl);
      assert.equal(url.searchParams.get('return_url'), ali.returnUrl);
      assert.equal(JSON.parse(url.searchParams.get('biz_content')).out_trade_no, order.orderId);
      const data = {
        notify_id: 'event',
        app_id: ali.appId,
        seller_id: ali.sellerId,
        out_trade_no: order.orderId,
        trade_no: trade,
        total_amount: (plan.priceFen / 100).toFixed(2),
        trade_status: 'TRADE_SUCCESS',
      };
      response({ ...data, code: '10000' });
      notify = () => service.webhook('alipay', aliNotify(data), {});
      await assert.rejects(
        service.webhook(
          'alipay',
          Buffer.from(aliNotify(data).toString().replace('TRADE_SUCCESS', 'TRADE_FINISHED')),
          {},
        ),
      );
      for (const change of [
        { seller_id: 'wrong' },
        { app_id: 'wrong' },
        { total_amount: '1.001' },
        { notify_id: 'mismatch', total_amount: '0.01' },
      ])
        await assert.rejects(service.webhook('alipay', aliNotify({ ...data, ...change }), {}));
    } else {
      if (type === 'wechat_native') assert.match(order.checkoutPayload.codeUrl, /^weixin:/);
      else {
        const js = order.checkoutPayload.jsapi;
        assert.ok(
          verify(
            'RSA-SHA256',
            Buffer.from([js.appId, js.timeStamp, js.nonceStr, js.package, ''].join('\n')),
            merchant.publicKey,
            Buffer.from(js.paySign, 'base64'),
          ),
        );
      }
      const data = {
        mchid: wx.mchid,
        appid: wx.appId,
        out_trade_no: order.orderId,
        trade_state: 'SUCCESS',
        transaction_id: trade,
        amount: { total: order.amountFen, currency: 'CNY' },
      };
      response(data);
      const raw = wxNotify(data);
      notify = () => service.webhook('wechatpay', raw, wxHeaders(raw));
      await assert.rejects(service.webhook('wechatpay', raw, wxHeaders(raw, 1)));
      await assert.rejects(service.webhook('wechatpay', raw, wxHeaders(raw, undefined, 'bad-serial')));
      await assert.rejects(service.webhook('wechatpay', raw, wxHeaders('bad-body')));
      for (const change of [{ mchid: 'wrong' }, { appid: 'wrong' }, { amount: { total: 1, currency: 'CNY' } }]) {
        const changed = wxNotify({ ...data, ...change }, 'mismatch');
        await assert.rejects(service.webhook('wechatpay', changed, wxHeaders(changed)));
      }
      const serial = 'CA'.repeat(20),
        certMode = createWechatpayProvider(
          { ...wx, certs: { [serial]: platform.publicKey } },
          { adapter: async () => assert.fail() },
        );
      assert.equal(certMode.verifyWebhook(raw, wxHeaders(raw, undefined, serial)).orderId, order.orderId);
    }
    assert.equal((await store.summary('buyer')).status, 'inactive');
    if (['alipay_wap', 'wechat_jsapi'].includes(type))
      assert.equal((await service.sync('buyer', order.orderId)).status, 'fulfilled');
    await notify();
    await notify();
    const membership = await store.summary('buyer');
    assert.equal(membership.grantSource, 'direct_payment');
    assert.equal(membership.available, plan.credits);
    assert.equal(membership.expiresAt - membership.startsAt, 30 * 86400);
    assert.equal(membership.paidFen, plan.priceFen);
    assert.equal(await db.collection('plusLedger').countDocuments({ kind: 'grant' }), 1);
    assert.equal(await db.collection('plusCycles').countDocuments({ orderId: order.orderId }), 1);
    await assert.rejects(service.detail('other', order.orderId), /NOT_FOUND/);
    const { refundFen } = await store.requestRefund('buyer');
    assert.equal(refundFen, plan.priceFen);
    const approval = { userId: 'buyer', orderId: order.orderId, actor: 'auditor', evidenceId: 'case' };
    assert.equal((await service.refund(approval)).requestedFen, refundFen);
    await assert.rejects(service.refund({ ...approval, apply: true }), /APPROVAL_REQUIRED/);
    const preview = await service.refund(approval);
    await service.refund({ ...approval, apply: true, confirmMoneyTransfer: true, approval: preview.approval });
    await notify();
    assert.equal((await store.summary('buyer')).status, 'refunded');
    assert.equal((await service.list('buyer')).refunds[0].status, 'refunded');
  });
}

test('direct config rejects sandbox, incomplete channel, bad keys and off-site return', async () => {
  const b64 = (pem) => Buffer.from(pem).toString('base64');
  const env = {
    PLUS_ALIPAY_ENABLED: 'true',
    PLUS_ALIPAY_APP_ID: ali.appId,
    PLUS_ALIPAY_SELLER_ID: ali.sellerId,
    PLUS_PAYMENT_RETURN_URL: RETURN_URL,
    PLUS_ALIPAY_PRIVATE_KEY_B64: b64(merchant.privateKey),
    PLUS_ALIPAY_PUBLIC_KEY_B64: b64(platform.publicKey),
  };
  assert.equal(directConfig(env, 'live').alipay.sellerId, ali.sellerId);
  assert.throws(() => directConfig(env, 'sandbox'));
  for (const change of [
    { PLUS_PAYMENT_RETURN_URL: 'https://example.invalid/' },
    { PLUS_ALIPAY_PRIVATE_KEY_B64: '' },
    { PLUS_ALIPAY_SELLER_ID: null },
  ])
    assert.throws(() => directConfig({ ...env, ...change }, 'live'));
});

test('staged public rollout requires live readiness, a valid direct provider and functioning presets for every tier', () => {
  const b64 = (pem) => Buffer.from(pem).toString('base64');
  const env = {
    NODE_ENV: 'production',
    PLUS_ENABLED: 'true',
    PLUS_ADMIN_ONLY: 'false',
    PLUS_PAYMENT_ENVIRONMENT: 'live',
    PLUS_LIVE_COMMERCE_READY: 'true',
    PLUS_NEW_TASKS_ENABLED: 'true',
    PLUS_NEW_PURCHASES_ENABLED: 'true',
    PLUS_MODEL_EXECUTION_ENABLED: 'true',
    PLUS_EXECUTION_MODE: 'managed',
    PLUS_PRICING_FILE: new URL('../billing/plus-cn-20261225-v7.json', import.meta.url),
    PLUS_BAILIAN_API_KEY: 'fixture',
    PLUS_ARK_API_KEY: 'fixture',
    PLUS_ZENMUX_API_KEY: 'fixture',
    PLUS_RUNWARE_API_KEY: 'fixture',
    PLUS_WECHATPAY_ENABLED: 'true',
    PLUS_WECHATPAY_MCH_ID: wx.mchid,
    PLUS_WECHATPAY_APP_ID: wx.appId,
    PLUS_WECHATPAY_SERIAL: wx.serial,
    PLUS_WECHATPAY_API_V3_KEY: wx.apiV3Key,
    PLUS_WECHATPAY_PRIVATE_KEY_B64: b64(merchant.privateKey),
    PLUS_WECHATPAY_PUBLIC_KEY_ID: id,
    PLUS_WECHATPAY_PUBLIC_KEY_B64: b64(platform.publicKey),
  };
  assert.equal(loadPlusConfig({}).adminOnly, true);
  assert.equal(loadPlusConfig({}).newPurchasesEnabled, false);
  const loaded = loadPlusConfig(env);
  for (const version of ['plus-20261214-v5','plus-20261225-v6','plus-20261231-v7']) {
    assert.throws(() => loadPlusConfig({ ...env, PLUS_PRICING_FILE:new URL('../billing/'+version+'.json',import.meta.url) }),/EDITION_MISMATCH/);
  }
  assert.equal(loaded.pricing.version, 'plus-cn-20261225-v7');
  assert.equal(loadPlusConfig({...env,PLUS_PRICING_FILE:undefined}).pricing.version,'plus-cn-20261231-v8');
  assert.equal(loaded.adminOnly, false);
  assert.deepEqual(loaded.enabledProviders, ['wechatpay']);
  assert.equal(loaded.direct.wechatpay.jsapi, false);
  for (const change of [
    { PLUS_LIVE_COMMERCE_READY: 'false' },
    { PLUS_WECHATPAY_ENABLED: 'false' },
    { PLUS_NEW_TASKS_ENABLED: 'false' },
    { PLUS_ARK_API_KEY: '' },
    { PLUS_ADMIN_PILOT_PLAN: 'ultra' },
    { PLUS_WECHATPAY_PUBLIC_KEY_ID: 'bad' },
  ])
    assert.throws(() => loadPlusConfig({ ...env, ...change }));
});

test('public sales still isolate admin actions and use raw authenticated provider callbacks', async () => {
  const { service: orders, store } = fixture();
  const app = express(),
    service = createPlusService({ config, store });
  const auth = {
    optionalSession: async (req) => (req.get('X-Test-Owner') ? { user: { id: req.get('X-Test-Owner') } } : null),
    plusOrders: orders,
  };
  app.use('/api/plus', createPlusRouter({ auth, service, config, isAllowed: (user) => user.id === 'auditor' }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/api/plus/';
    const headers = { 'X-Test-Owner': 'buyer', 'X-Workspace-Account': 'buyer', 'Content-Type': 'application/json' };
    const request = (path, body) =>
      fetch(url + path, { headers, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}) });
    const { capabilities } = await (await request('catalog')).json();
    assert.equal(capabilities.canPurchase, true);
    assert.equal(capabilities.canInspectAdmin, false);
    for (const path of ['admin/reconcile', 'admin/refunds/approve', 'admin/pilot/end']) {
      assert.equal((await request(path, { actor: 'auditor', isAdmin: true })).status, 403);
    }
    assert.equal((await request('admin/review-queue')).status, 403);
    const order = await (await request('orders', input('plus', 'alipay_page'))).json();
    assert.equal(order.status, 'paying');
    const raw = aliNotify({
      notify_id: 'raw-event',
      app_id: ali.appId,
      seller_id: ali.sellerId,
      out_trade_no: order.orderId,
      trade_no: 'raw-trade',
      total_amount: '39.00',
      trade_status: 'TRADE_SUCCESS',
      subject: '图研 Plus · 30 天',
    });
    const notify = (body) =>
      fetch(url + 'webhooks/alipay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
    assert.equal((await notify(Buffer.from('sign=invalid'))).status, 400);
    assert.equal((await notify(raw)).status, 200);
    assert.equal(await (await notify(raw)).text(), 'success');
    assert.equal((await (await request('orders/' + order.orderId)).json()).status, 'fulfilled');
    assert.equal((await (await request('account')).json()).membership.available, 2000);
    assert.equal((await (await request('refund/request', {})).json()).refundFen, 3900);
    assert.equal((await (await request('orders')).json()).refunds[0].status, 'requested');
  } finally {
    server.close();
  }
});
