import { AlipaySdk } from 'alipay-sdk';
import { requirePayment, receipt, checkRefund, notifyUrl, returnUrl, refundRejection } from './common.js';

function fen(text) {
  requirePayment(typeof text === 'string' && /^\d{1,10}(\.\d{1,2})?$/.test(text));
  const [whole, part = ''] = text.split('.');
  return Number(whole) * 100 + Number(part.padEnd(2, '0'));
}
const yuan = (value) => Math.floor(value / 100) + '.' + String(value % 100).padStart(2, '0');
const succeeded = (status) => ['TRADE_SUCCESS', 'TRADE_FINISHED'].includes(status);
const noFunds = (data) =>
  [undefined, 'N'].includes(data.fund_change) &&
  data.refund_status === undefined &&
  data.gmt_refund_pay === undefined &&
  data.refund_detail_item_list === undefined &&
  [data.refund_fee, data.send_back_fee, data.refund_amount].every((v) => v === undefined || v === '0' || v === '0.00');

export function createAlipayProvider(
  config,
  sdk = new AlipaySdk({
    appId: config.appId,
    privateKey: config.privateKey,
    alipayPublicKey: config.publicKey,
    keyType: 'PKCS8',
    signType: 'RSA2',
    camelcase: false,
    timeout: 12000,
  }),
) {
  const exec = async (method, bizContent) => {
    const result = await sdk.exec('alipay.trade.' + method, { bizContent }, { validateSign: true });
    if (result.code === '40004' && result.sub_code === 'ACQ.TRADE_NOT_EXIST' && method === 'query')
      return { trade_status: 'NOT_FOUND' };
    if (
      result.code === '40004' &&
      noFunds(result) &&
      ['out_trade_no', 'trade_no', 'out_request_no'].every(
        (k) => result[k] === undefined || result[k] === bizContent[k],
      )
    ) {
      if (method === 'refund' && ['ACQ.SELLER_BALANCE_NOT_ENOUGH', 'ACQ.INVALID_PARAMETER'].includes(result.sub_code))
        throw refundRejection(result.sub_code);
      if (method === 'fastpay.refund.query' && result.sub_code === 'ACQ.REFUND_NOT_EXIST') return { notFound: true };
    }
    requirePayment(result.code === '10000', 'PLUS_PAYMENT_CHECK_UNKNOWN', 503);
    return result;
  };
  return {
    async createCheckout(order) {
      const wap = order.tradeType === 'alipay_wap';
      requirePayment(wap || order.tradeType === 'alipay_page');
      requirePayment(config.returnUrl === returnUrl(config.publicSiteOrigin) && config.notifyUrl === notifyUrl('alipay', config.publicSiteOrigin));
      const payUrl = sdk.pageExecute(wap ? 'alipay.trade.wap.pay' : 'alipay.trade.page.pay', 'GET', {
        notifyUrl: config.notifyUrl,
        returnUrl: config.returnUrl,
        bizContent: {
          out_trade_no: order.orderId,
          total_amount: yuan(order.amountFen),
          seller_id: config.sellerId,
          subject: '图研 ' + order.tierSnapshot.name + ' · 30 天',
          product_code: wap ? 'QUICK_WAP_WAY' : 'FAST_INSTANT_TRADE_PAY',
          time_expire: new Date(order.expiresAt + 8 * 3600000).toISOString().slice(0, 19).replace('T', ' '),
        },
      });
      requirePayment(new URL(payUrl).origin === 'https://openapi.alipay.com');
      return { payUrl };
    },
    verifyWebhook(raw) {
      const params = new URLSearchParams(raw.toString('utf8')),
        data = Object.fromEntries(params);
      requirePayment(
        params.size === Object.keys(data).length && data.sign_type === 'RSA2' && sdk.checkNotifySignV2({ ...data }),
      );
      requirePayment(
        data.app_id === config.appId &&
          data.seller_id === config.sellerId &&
          succeeded(data.trade_status) &&
          data.notify_id,
      );
      return receipt(data.out_trade_no, data.trade_no, fen(data.total_amount), data.notify_id);
    },
    async queryOrder(order) {
      const data = await exec('query', { out_trade_no: order.orderId });
      if (data.trade_status === 'NOT_FOUND') return { missing: true };
      requirePayment(data.out_trade_no === order.orderId && (!data.seller_id || data.seller_id === config.sellerId));
      if (!succeeded(data.trade_status)) return { closed: data.trade_status === 'TRADE_CLOSED' };
      return receipt(data.out_trade_no, data.trade_no, fen(data.total_amount));
    },
    async closeOrder(order) {
      const data = await exec('close', { out_trade_no: order.orderId });
      requirePayment(data.out_trade_no === order.orderId);
    },
    async queryRefund(order, refund) {
      checkRefund(order, refund);
      const data = await exec('fastpay.refund.query', {
        out_trade_no: order.orderId,
        trade_no: order.providerTradeNo,
        out_request_no: refund.refundId,
      });
      if (data.notFound === true && !data.code) return { notFound: true };
      requirePayment(data.total_amount === undefined || fen(data.total_amount) === order.amountFen);
      // A signed empty success may contain only code, msg and the SDK trace.
      // Any identifiers returned still have to match, even after indexing lag.
      if (data.code === '10000' && noFunds(data) && !data.sub_code) {
        requirePayment(
          (data.out_trade_no === undefined || data.out_trade_no === order.orderId) &&
            (data.trade_no === undefined || data.trade_no === order.providerTradeNo) &&
            (data.out_request_no === undefined || data.out_request_no === refund.refundId) &&
            (!refund.approvedAt || Date.now() - refund.approvedAt >= 10_000),
        );
        return { notFound: true };
      }
      requirePayment(
        data.out_trade_no === order.orderId &&
          data.trade_no === order.providerTradeNo &&
          data.out_request_no === refund.refundId &&
          data.refund_status === 'REFUND_SUCCESS' &&
          fen(data.refund_amount) === refund.requestedFen,
      );
      return { completed: true, providerRefundNo: refund.refundId };
    },
    async refundOrder(order, refund) {
      checkRefund(order, refund);
      const data = await exec('refund', {
        out_trade_no: order.orderId,
        trade_no: order.providerTradeNo,
        out_request_no: refund.refundId,
        refund_amount: yuan(refund.requestedFen),
      });
      requirePayment(
        data.out_trade_no === order.orderId &&
          data.trade_no === order.providerTradeNo &&
          (data.out_request_no === undefined || data.out_request_no === refund.refundId) &&
          fen(data.refund_fee) === refund.requestedFen &&
          data.fund_change === 'Y',
      );
      return { completed: true, providerRefundNo: refund.refundId };
    },
  };
}
