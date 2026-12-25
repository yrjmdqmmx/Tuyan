import { siteConfig } from '../../../../packages/api/src/site.mjs';
export const CN_TERMS_VERSION = 'membership-20261225-v2';
export const TERMS_VERSION = 'membership-20261224-v1';
export const returnUrl = (origin = siteConfig(process.env).publicSiteOrigin) => origin + '/?view=account&section=account';
export const RETURN_URL = returnUrl();
export const notifyUrl = (provider, origin = siteConfig(process.env).publicSiteOrigin) => origin + '/api/plus/webhooks/' + provider;
export function requirePayment(condition, code = 'PLUS_INVALID_PAYMENT', status = 400) {
  if (!condition) throw Object.assign(Error(code), { code, status });
}
export function receipt(orderId, providerTradeNo, amountFen, eventId) {
  requirePayment(
    typeof orderId === 'string' &&
      /^[a-f0-9]{32}$/.test(orderId) &&
      typeof providerTradeNo === 'string' &&
      /^[a-zA-Z0-9_-]{1,100}$/.test(providerTradeNo) &&
      Number.isSafeInteger(amountFen) &&
      amountFen > 0,
  );
  requirePayment(!eventId || (typeof eventId === 'string' && eventId.length <= 200));
  return { orderId, providerTradeNo, amountFen, eventId: eventId || 'query-' + providerTradeNo };
}
export function checkRefund(order, refund) {
  requirePayment(
    typeof refund.refundId === 'string' &&
      /^[a-zA-Z0-9_-]{1,64}$/.test(refund.refundId) &&
      typeof order.providerTradeNo === 'string' &&
      order.providerTradeNo &&
      order.orderId === refund.orderId &&
      order.provider === refund.provider &&
      order.amountFen === refund.paidFenCap &&
      Number.isSafeInteger(refund.requestedFen) &&
      refund.requestedFen > 0 &&
      refund.requestedFen <= order.amountFen,
  );
}

// Never persist or echo free-form provider text (including echoed request parameters).
const rejectionMessages = new Map([
  ['ACQ.SELLER_BALANCE_NOT_ENOUGH', '卖家余额不足'],
  ['ACQ.INVALID_PARAMETER', '退款参数无效'],
  ['NOT_ENOUGH', '商户余额不足'],
  ['INVALID_REQUEST', '退款请求无效'],
  ['RESOURCE_NOT_EXISTS', '退款关联资源不存在'],
]);
export function refundRejection(providerSubCode) {
  requirePayment(rejectionMessages.has(providerSubCode), 'PLUS_PAYMENT_CHECK_UNKNOWN', 503);
  const code = 'PLUS_REFUND_PROVIDER_REJECTED';
  return Object.assign(Error(code), {
    code,
    status: 409,
    definiteRejection: true,
    providerSubCode,
    providerSubMsg: rejectionMessages.get(providerSubCode),
  });
}
