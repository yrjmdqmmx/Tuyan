import { ui } from '../lib/siteText.js';
import { useEffect, useRef, useState } from 'react';
import { formatYuan } from './plusCatalog.js';

const statuses = {
  created: '等待渠道确认',
  paying: '待支付',
  fulfilled: '已开通',
  paid: '已付款',
  closed: '已关闭',
  refund_pending: '退款处理中',
  refunded: '已退款',
  disputed: '待核对',
};
const channel = { alipay: '支付宝', wechatpay: '微信支付' };
const pending = (o) => ['paying', 'created'].includes(o?.status);
const money = (fen) => '¥' + formatYuan(fen);

export function Checkout({ catalog, plan, initial, request, onClose, refresh }) {
  const [provider, setProvider] = useState(initial?.provider || catalog.capabilities.enabledProviders[0]);
  const [agreed, setAgreed] = useState(false),
    [order, setOrder] = useState(initial),
    [image, setImage] = useState('');
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const dialog = useRef(null),
    key = useRef(null);
  useEffect(() => {
    const el = dialog.current;
    if (el.showModal) el.showModal();
    else el.setAttribute('open', '');
    return () => el.close?.();
  }, []);
  const payload = order?.checkoutPayload;
  useEffect(() => {
    let live = true;
    if (payload?.codeUrl)
      import('qrcode')
        .then((qr) => qr.default.toDataURL(payload.codeUrl, { width: 432, margin: 4 }))
        .then((src) => {
          if (live) setImage(src);
        })
        .catch(() => {
          if (live) setError('二维码载入失败，请重新打开订单。');
        });
    return () => {
      live = false;
    };
  }, [payload?.codeUrl]);
  useEffect(() => {
    if (!pending(order)) return;
    let live = true,
      reading = false;
    const timer = setInterval(async () => {
      if (document.hidden || reading || busy) return;
      reading = true;
      try {
        const current = await request('/orders/' + order.orderId);
        if (live) setOrder(current);
      } catch {
        if (live) setError('订单查询暂不可用，请手动核对。');
      } finally {
        reading = false;
      }
    }, 5000);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [order?.orderId, order?.status, busy, request]);
  const confirmed = order?.status === 'fulfilled';
  useEffect(() => {
    if (confirmed) refresh().catch(() => setError('请刷新查看会员权益。'));
  }, [confirmed]);
  async function submit() {
    if (busy || (!order && !agreed)) return;
    setBusy(true);
    setError('');
    try {
      const mobile = /iPhone|Android/i.test(navigator.userAgent);
      const jsapi = catalog.capabilities.jsapi && window.WeixinJSBridge;
      const tradeType =
        provider === 'alipay' ? (mobile ? 'alipay_wap' : 'alipay_page') : jsapi ? 'wechat_jsapi' : 'wechat_native';
      key.current ??= crypto.randomUUID();
      const next = order
        ? await request('/orders/' + order.orderId + '/sync', {})
        : await request('/orders', {
            provider,
            tradeType,
            planId: plan.tier,
            acceptedTermsVersion: catalog.termsVersion,
            idempotencyKey: key.current,
          });
      setOrder(next);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog ref={dialog} className="tw-bill-dialog" aria-labelledby="bill-heading" onCancel={onClose}>
      <header className="tw-bill-header">
        <h3 id="bill-heading">{plan.name} · 30 个自然日</h3>
        <button type="button" className="tw-plus-button tw-bill-close" aria-label="关闭" onClick={onClose}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M6 6 18 18M18 6 6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </button>
      </header>
      <div className="tw-bill-summary">
        <p className="tw-bill-price">{money(order?.amountFen ?? plan.priceFen)}</p>
        <p>{plan.credits.toLocaleString('zh-CN')} 积分 · 不自动续费 · 到期清零</p>
      </div>
      {!order ? (
        <>
          <fieldset>
            <legend>支付方式</legend>
            <div className="tw-bill-methods">
              {catalog.capabilities.enabledProviders.map((p) => (
                <label key={p}>
                  <input type="radio" name="payment" checked={provider === p} onChange={() => setProvider(p)} />
                  {channel[p]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="tw-bill-terms">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>
              我已阅读并同意
              <a href="/membership-terms.html" target="_blank" rel="noopener noreferrer">
                《付费会员与退款条款》
              </a>
            </span>
          </label>
        </>
      ) : (
        <>
          <p className="tw-bill-status" role="status">
            {channel[provider]} · {statuses[order.status]}
          </p>
          {pending(order) && (
            <>
              {image && <img className="tw-bill-qr" width="216" height="216" src={image} alt="微信扫码支付" />}
              {payload?.payUrl && (
                <a
                  className="tw-primary tw-plus-button"
                  href={payload.payUrl}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  前往支付宝支付 {money(order.amountFen)}
                </a>
              )}
              {payload?.jsapi && (
                <button
                  type="button"
                  className="tw-primary tw-plus-button"
                  onClick={() => window.WeixinJSBridge?.invoke('getBrandWCPayRequest', payload.jsapi, submit)}
                >
                  微信支付 {money(order.amountFen)}
                </button>
              )}
              <small className="tw-bill-reference">
                <span title={order.orderId}>
                  订单 <span className="tw-plus-sr">{order.orderId}</span>
                  <span aria-hidden="true">
                    {order.orderId.length > 12 ? order.orderId.slice(0, 5) + '…' + order.orderId.slice(-6) : order.orderId}
                  </span>
                </span>
                <span>{new Date(order.expiresAt).toLocaleTimeString('zh-CN')} 前有效</span>
              </small>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {(!order || pending(order)) && (
        <button
          type="button"
          className="tw-primary tw-plus-button"
          disabled={busy || (!order && !agreed)}
          onClick={submit}
        >
          {busy ? '正在核对…' : order ? '我已完成支付' : '确认订单 ' + money(plan.priceFen)}
        </button>
      )}
    </dialog>
  );
}

export function PaymentHistory({ request, account, reopen }) {
  const [value, setValue] = useState(null);
  useEffect(() => {
    let live = true;
    request('/orders')
      .then((v) => {
        if (live) setValue(v);
      })
      .catch(() => {
        if (live) setValue({ error: true });
      });
    return () => {
      live = false;
    };
  }, [account, request]);
  return (
    <section className="tw-bill-section">
      <h3>订单与退款记录</h3>
      {value?.error ? (
        <p role="alert">订单暂时无法载入</p>
      ) : value?.orders?.length ? (
        value.orders.map((o) => {
          const refund = value.refunds?.find((r) => r.orderId === o.orderId);
          return (
            <div className="tw-bill-row" key={o.orderId}>
              <div>
                <strong>
                  {o.planId.toUpperCase()} · {channel[o.provider]} · {money(o.amountFen)}
                </strong>
                <small>
                  {new Date(o.createdAt).toLocaleString('zh-CN')} · 订单 {o.orderId}
                </small>
              </div>
              <span>
                {statuses[o.status]} {refund && money(refund.requestedFen)}
              </span>
              {pending(o) && (
                <button type="button" className="tw-plus-button" onClick={() => reopen(o)}>
                  查看订单
                </button>
              )}
            </div>
          );
        })
      ) : (
        <p>{value ? '暂无订单' : '正在查询…'}</p>
      )}
      <a href="/membership-terms.html#invoice" target="_blank" rel="noopener noreferrer">
        数电电子发票申请说明
      </a>
    </section>
  );
}

export function PendingTasks({ pending, request, refresh, onSelectTask }) {
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  async function run(task, action) {
    if (action === 'finalize' && !window.confirm(ui('结束后无法恢复，将按已确认用量结算。费用待核对时继续预留积分。')))
      return;
    if (action === 'resume' && !window.confirm(ui('继续原任务将使用原有预留积分，按实际用量结算。'))) return;
    setBusy(true);
    setError('');
    try {
      await request('/jobs/' + encodeURIComponent(task.key) + (action ? '/' + action : ''), action ? {} : undefined);
      await refresh();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="tw-bill-section">
      <h3>{ui('预留中的任务')}</h3>
      {pending.map((task) => (
        <div className="tw-bill-row" key={task.key}>
          {task.workspace?.taskId && onSelectTask ? (
            <button type="button" className="tw-plus-button" onClick={() => onSelectTask(task.workspace.taskId)}>
              {ui('查看任务')} {task.workspace.taskId}
            </button>
          ) : (
            <span>{task.key}</span>
          )}
          <strong>
            {ui('预留')} {task.credits} · {task.canResume ? ui('可恢复') : task.status === 'running' ? ui('执行中') : ui('核对中')}
          </strong>
          <button type="button" className="tw-plus-button" disabled={busy} onClick={() => run(task)}>
            {ui('重新核对')}
          </button>
          {task.canResume && (
            <>
              <button type="button" className="tw-plus-button" disabled={busy} onClick={() => run(task, 'resume')}>
                {ui('继续任务')}
              </button>
              <button
                type="button"
                className="tw-plus-button is-danger"
                disabled={busy}
                onClick={() => run(task, 'finalize')}
              >
                {ui('结束并结算')}
              </button>
            </>
          )}
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
