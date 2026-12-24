export const PLUS_INDEXES=[
  ['plusOrders',{orderId:1},{unique:true,name:'plus_order_id'}],
  ['plusOrders',{namespace:1,userId:1,idempotencyKey:1},{unique:true,name:'plus_order_retry'}],
  // Cycles cannot overlap, so also prevent parallel checkouts of different plans.
  ['plusOrders',{namespace:1,userId:1},{unique:true,partialFilterExpression:{pending:true},name:'plus_pending_intent'}],
  ['plusOrders',{providerTradeNo:1},{unique:true,sparse:true,name:'plus_provider_trade'}],
  ['plusOrders',{namespace:1,pending:1,createdAt:1},{name:'plus_pending_reconciliation'}],
  ['plusOrders',{namespace:1,userId:1,createdAt:-1},{name:'plus_order_history'}],
  ['plusPaymentEvents',{eventId:1},{unique:true,name:'plus_event_id'}],
  ['plusPaymentEvents',{namespace:1,status:1,receivedAt:1},{name:'plus_event_inbox'}],
  ['plusRefunds',{refundId:1},{unique:true,name:'plus_refund_id'}],
  ['plusRefunds',{orderId:1},{unique:true,name:'plus_refund_order'}],
  ['plusRefunds',{namespace:1,userId:1,createdAt:-1},{name:'plus_refund_history'}],
  ['plusCycles',{userId:1,namespace:1,startsAt:1},{unique:true,name:'plus_cycle_identity'}],
  ['plusOperations',{userId:1,namespace:1,status:1,createdAt:1},{name:'plus_pending_operations'}],
  ['plusLedger',{userId:1,namespace:1,at:-1},{name:'plus_account_history'}],
  ['plusLedger',{userId:1,namespace:1,at:-1,_id:-1},{name:'plus_account_history_cursor'}],
  ['plusOperations',{namespace:1,status:1,nextReconcileAt:1,createdAt:1},{name:'plus_reconcile_operations'}],
  ['plusAccounts',{namespace:1,checkoutPending:1,nextReconcileAt:1,checkoutIssuedAt:1},{name:'plus_reconcile_checkouts'}],
  ['plusRequestLimits',{expiresAt:1},{expireAfterSeconds:0,name:'plus_request_window_expiry'}],
];
export async function ensurePlusIndexes(db){for(const [name,keys,options]of PLUS_INDEXES)await db.collection(name).createIndex(keys,options);}
