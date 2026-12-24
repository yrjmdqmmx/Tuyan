export const TERMS_VERSION = 'membership-20261224-v1';
export const RETURN_URL = 'https://tuyansci.cn/?view=account&section=account';
export const notifyUrl = (provider) => 'https://tuyansci.cn/api/plus/webhooks/' + provider;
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
    order.orderId === refund.orderId &&
      order.provider === refund.provider &&
      order.amountFen === refund.paidFenCap &&
      Number.isSafeInteger(refund.requestedFen) &&
      refund.requestedFen > 0 &&
      refund.requestedFen <= order.amountFen,
  );
}
