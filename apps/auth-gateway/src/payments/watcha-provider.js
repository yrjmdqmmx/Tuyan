import { createPlusWatcha } from '../plus-watcha.js';
import { requirePayment } from './common.js';

// Entitlement only. Watcha access cannot attest a cash amount or a refund.
export function createWatchaProvider(options) {
  const { access } = createPlusWatcha(options);
  const unsupported = () => requirePayment(false, 'PLUS_PAYMENT_NOT_CONFIGURED', 503);
  const queryOrder = (order) => access(order.userId, { planId: order.planId });
  return {
    access,
    queryOrder,
    async createCheckout(order) {
      const { purchaseUrl } = await queryOrder(order);
      requirePayment(purchaseUrl, 'PLUS_PAYMENT_CHECK_UNKNOWN', 503);
      return { payUrl: purchaseUrl };
    },
    verifyWebhook: unsupported,
    closeOrder: unsupported,
    refundOrder: unsupported,
  };
}
