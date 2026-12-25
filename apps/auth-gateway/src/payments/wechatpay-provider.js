import plugin from 'wechatpay-axios-plugin';
import { requirePayment, receipt, checkRefund, notifyUrl, refundRejection } from './common.js';
const { Decorator, Formatter, Aes, Rsa } = plugin;
const refundPath = '/v3/refund/domestic/refunds';
// The SDK skips signature verification for statuses rejected by validateStatus.
// Only classify resolved, verified responses. Never trust an Axios error body.
const verifyRefund = { validateStatus: (status) => status === 200 || (status >= 400 && status < 500) };
const noRefund = (data) =>
  data &&
  ['status', 'refund_id', 'out_refund_no', 'amount', 'success_time'].every((field) => data[field] === undefined);

function refundResult(data, order, refund) {
  requirePayment(
    data.out_refund_no === refund.refundId &&
      data.transaction_id === order.providerTradeNo &&
      (data.out_trade_no === undefined || data.out_trade_no === order.orderId) &&
      typeof data.refund_id === 'string' &&
      /^[\w-]{1,100}$/.test(data.refund_id) &&
      (!refund.providerRefundNo || data.refund_id === refund.providerRefundNo) &&
      data.amount?.refund === refund.requestedFen &&
      data.amount.total === order.amountFen &&
      data.amount.currency === 'CNY' &&
      ['SUCCESS', 'PROCESSING'].includes(data.status),
    'PLUS_REFUND_PENDING',
    409,
  );
  return {
    completed: data.status === 'SUCCESS',
    processing: data.status === 'PROCESSING',
    providerRefundNo: data.refund_id,
  };
}

export function createWechatpayProvider(config, { adapter, now = Date.now } = {}) {
  const { mchid, appId, privateKey, serial, certs, apiV3Key } = config;
  const client = Decorator.jsonBased({
    mchid,
    serial,
    privateKey,
    certs: { ...certs },
    maxRedirects: 0,
    timeout: 12000,
    ...(adapter ? { adapter } : {}),
  });
  const path = (order) => '/v3/pay/transactions/out-trade-no/' + encodeURIComponent(order.orderId);
  function validate(data, id) {
    requirePayment(
      data.mchid === mchid && data.appid === appId && data.trade_state === 'SUCCESS' && data.amount?.currency === 'CNY',
    );
    return receipt(data.out_trade_no, data.transaction_id, data.amount.total, id);
  }
  return {
    async createCheckout(order, { openid } = {}) {
      const js = order.tradeType === 'wechat_jsapi';
      requirePayment(
        config.notifyUrl === notifyUrl('wechatpay', config.publicSiteOrigin) &&
          (js ? config.jsapi && openid : order.tradeType === 'wechat_native'),
      );
      const { data } = await client.post('/v3/pay/transactions/' + (js ? 'jsapi' : 'native'), {
        appid: appId,
        mchid,
        out_trade_no: order.orderId,
        description: '图研 ' + order.tierSnapshot.name + ' · 30 天',
        time_expire: new Date(order.expiresAt).toISOString().replace(/\.\d{3}Z$/, '+00:00'),
        notify_url: config.notifyUrl,
        amount: { total: order.amountFen, currency: 'CNY' },
        ...(js ? { payer: { openid } } : {}),
      });
      if (!js) {
        requirePayment(/^weixin:\/\/wxpay\/bizpayurl\?[^\s]{1,1024}$/.test(data.code_url));
        return { codeUrl: data.code_url };
      }
      requirePayment(typeof data.prepay_id === 'string' && data.prepay_id);
      const nonceStr = Formatter.nonce(),
        timeStamp = String(Math.floor(now() / 1000)),
        pkg = 'prepay_id=' + data.prepay_id;
      return {
        jsapi: {
          appId,
          timeStamp,
          nonceStr,
          package: pkg,
          signType: 'RSA',
          paySign: Rsa.sign([appId, timeStamp, nonceStr, pkg, ''].join('\n'), privateKey),
        },
      };
    },
    verifyWebhook(raw, headers) {
      const time = headers['wechatpay-timestamp'],
        nonce = headers['wechatpay-nonce'],
        serial = headers['wechatpay-serial'],
        signature = headers['wechatpay-signature'];
      requirePayment(
        /^\d{10}$/.test(time) &&
          Math.abs(now() / 1000 - Number(time)) <= 300 &&
          nonce &&
          signature &&
          Object.hasOwn(certs, serial),
      );
      const text = raw.toString('utf8');
      requirePayment(Rsa.verify(Formatter.response(time, nonce, text), signature, certs[serial]));
      const { id, event_type, resource } = JSON.parse(text);
      requirePayment(
        id &&
          event_type === 'TRANSACTION.SUCCESS' &&
          resource?.algorithm === 'AEAD_AES_256_GCM' &&
          resource.nonce?.length === 12,
      );
      return validate(
        JSON.parse(Aes.AesGcm.decrypt(resource.ciphertext, apiV3Key, resource.nonce, resource.associated_data)),
        id,
      );
    },
    async queryOrder(order) {
      const { data } = await client.get(path(order) + '?mchid=' + mchid);
      requirePayment(data.mchid === mchid && data.appid === appId && data.out_trade_no === order.orderId);
      return data.trade_state === 'SUCCESS' ? validate(data) : { closed: data.trade_state === 'CLOSED' };
    },
    async closeOrder(order) {
      await client.post(path(order) + '/close', { mchid });
    },
    async queryRefund(order, refund) {
      checkRefund(order, refund);
      const { status, data } = await client.get(refundPath + '/' + encodeURIComponent(refund.refundId), verifyRefund);
      if (status === 404 && noRefund(data) && data.code === 'RESOURCE_NOT_EXISTS') return { notFound: true };
      requirePayment(status === 200, 'PLUS_REFUND_PENDING', 409);
      return refundResult(data, order, refund);
    },
    async refundOrder(order, refund) {
      if (refund.status === 'processing') return this.queryRefund(order, refund);
      checkRefund(order, refund);
      const { status, data } = await client.post(
        refundPath,
        {
          transaction_id: order.providerTradeNo,
          out_refund_no: refund.refundId,
          amount: { refund: refund.requestedFen, total: order.amountFen, currency: 'CNY' },
        },
        verifyRefund,
      );
      if (
        [400, 403, 404].includes(status) &&
        noRefund(data) &&
        ['NOT_ENOUGH', 'INVALID_REQUEST', 'RESOURCE_NOT_EXISTS'].includes(data.code)
      )
        throw refundRejection(data.code);
      requirePayment(status === 200, 'PLUS_PAYMENT_CHECK_UNKNOWN', 503);
      return refundResult(data, order, refund);
    },
  };
}
