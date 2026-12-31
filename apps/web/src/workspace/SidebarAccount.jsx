import { ui } from '../lib/siteText.js';
import { visibleAccountEmail } from '../hooks/usePhoneAuth.js';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, LogIn, LogOut, MoreHorizontal, Settings, ShieldCheck, Sparkles } from 'lucide-react';
import { appPath } from '../appPaths.js';
import { defaultAvatarUrl } from '../config.js';
import SidebarTooltip from './SidebarTooltip.jsx';

const ITEM_SELECTOR = '[role="menuitem"]:not(:disabled)';

const credits = value => value.toLocaleString('en-US');
// Plan and credit status for admins with subscription access. An active cycle
// shows its balance over the tier's grant; otherwise the entry opens the plans.
function PlusStatus({ summary }) {
  const active = !!summary?.active && summary.total > 0;
  const title = active ? `${summary.planName} ${ui('套餐')}` : ui('订阅套餐');
  const balance = active && `${credits(summary.available)} / ${credits(summary.total)} ${ui('积分')}`;
  return <>
    <Sparkles size={20} aria-hidden="true"/>
    <span className="tw-account-plan">
      <span className="tw-account-plan-title">{title}</span>
      {active && <><span className="tw-account-plan-credits"><span>{balance}</span>{summary.held > 0 && <small>{ui('预留')} {credits(summary.held)}</small>}</span>
        <span className="tw-account-plan-meter" aria-hidden="true"><span style={{ width: `${Math.min(100, summary.available / summary.total * 100)}%` }}/></span></>}
    </span>
    <ChevronRight size={16} className="tw-account-chevron" aria-hidden="true"/>
  </>;
}
const plusLabel = summary => summary?.active && summary.total > 0
  ? `${summary.planName} ${ui('套餐，可用')} ${credits(summary.available)} / ${credits(summary.total)} ${ui('积分')}${summary.held > 0 ? `${ui('，预留')} ${credits(summary.held)}` : ''}` : ui('订阅套餐');

function AccountPopover({ id, triggerRef, compact, user, onClose, onSignIn, onSignOut, onAccountSettings, onAdmin, onPlus, plusSummary = null, accountPending = false }) {
  const panel = useRef(null), closeRef = useRef(onClose);
  closeRef.current = onClose;
  const noticeId = useId();
  const authAction = user ? onSignOut : onSignIn;
  useLayoutEffect(() => {
    function position() {
      const anchor = triggerRef.current?.getBoundingClientRect(), box = panel.current;
      if (!anchor || !box) return;
      // The rail menu grows upward beside the avatar; the expanded menu sits above its row.
      const bottom = compact ? anchor.bottom : anchor.top - 8;
      box.style.maxHeight = `${Math.max(0, bottom - 8)}px`;
      box.style.left = `${Math.max(8, Math.min(compact ? anchor.right + 12 : anchor.left, window.innerWidth - box.offsetWidth - 8))}px`;
      box.style.top = `${Math.max(8, bottom - box.offsetHeight)}px`;
    }
    position();
    const observer = new ResizeObserver(position);
    observer.observe(panel.current);
    window.addEventListener('resize', position);
    document.addEventListener('scroll', position, true);
    return () => { observer.disconnect(); window.removeEventListener('resize', position); document.removeEventListener('scroll', position, true); };
  }, [triggerRef, compact]);
  useLayoutEffect(() => { panel.current.querySelector(ITEM_SELECTOR)?.focus({ preventScroll: true }); }, []);
  useEffect(() => {
    const outside = event => {
      if (!panel.current?.contains(event.target) && !triggerRef.current?.contains(event.target)) closeRef.current(false);
    };
    const escape = event => {
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeRef.current(true); }
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    document.addEventListener('keydown', escape, true);
    return () => { document.removeEventListener('pointerdown', outside, true); document.removeEventListener('focusin', outside); document.removeEventListener('keydown', escape, true); };
  }, [triggerRef]);
  function moveFocus(event) {
    const items = [...panel.current.querySelectorAll(ITEM_SELECTOR)], index = items.indexOf(document.activeElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
      items[next]?.focus();
    } else if (event.key === 'Tab') {
      // Portaled items are outside normal tab order. Continue from the avatar, within a mobile dialog when present.
      event.preventDefault(); event.stopPropagation();
      const scope = triggerRef.current.closest('[role="dialog"]') || document;
      const controls = [...scope.querySelectorAll('button:not(:disabled), a[href], input:not(:disabled), textarea:not(:disabled), select:not(:disabled), summary')]
        .filter(el => !panel.current.contains(el) && !el.closest('[hidden],[inert]') && (!el.closest('details:not([open])') || el.tagName === 'SUMMARY'));
      const index = controls.indexOf(triggerRef.current);
      const next = controls[(index + (event.shiftKey ? -1 : 1) + controls.length) % controls.length];
      onClose(false); (next || triggerRef.current).focus({ preventScroll: true });
    } else if (event.key === ' ' && event.target.tagName === 'A') {
      event.preventDefault(); event.target.click();
    }
  }
  function run(event, action) { onClose(true, event.detail > 0); action?.(); }
  const settingsContent = <><Settings size={20} aria-hidden="true" /><span>{ui('账户设置')}</span><ChevronRight size={16} className="tw-account-chevron" aria-hidden="true" /></>;
  const menu = <div className="tw-account-popover" ref={panel} onKeyDown={moveFocus}>
    <div className="tw-account-identity"><img src={user?.image || defaultAvatarUrl} alt="" /><div><strong>{user?.name || visibleAccountEmail(user?.email) || (user ? ui('图研用户') : (accountPending ? ui('正在检查账号状态') : ui('未登录')))}</strong>{user?.name && visibleAccountEmail(user.email) && <small>{visibleAccountEmail(user.email)}</small>}</div></div>
    <div role="menu" aria-label={ui("账户菜单")} id={id}>
      <div className="tw-account-separator" role="separator" />
      {user && onPlus && <button type="button" role="menuitem" tabIndex={-1} className="tw-account-plus" aria-label={plusLabel(plusSummary)} onClick={event => run(event, onPlus)}><PlusStatus summary={plusSummary}/></button>}
      {onAccountSettings ? <button type="button" role="menuitem" tabIndex={-1} disabled={accountPending} onClick={event => run(event, onAccountSettings)}>{settingsContent}</button>
        : <a role="menuitem" tabIndex={-1} href={appPath('/?view=account')} onClick={event => onClose(true, event.detail > 0)}>{settingsContent}</a>}
      {user && onAdmin && <button type="button" role="menuitem" tabIndex={-1} onClick={event => run(event, onAdmin)}><ShieldCheck size={20} aria-hidden="true"/><span>{ui('站长页')}</span><ChevronRight size={16} className="tw-account-chevron" aria-hidden="true"/></button>}
      <div className="tw-account-separator" role="separator" />
      <button type="button" role="menuitem" tabIndex={-1} disabled={!authAction || accountPending} aria-describedby={!authAction ? noticeId : undefined} onClick={event => run(event, authAction)}>{user ? <LogOut size={20} aria-hidden="true" /> : <LogIn size={20} aria-hidden="true" />}<span>{user ? ui('退出登录') : ui('登录 / 注册')}</span></button>
    </div>
    {!authAction && <p className="tw-account-notice" id={noticeId}>{ui('本地预览未连接账号服务')}{user ? '。' : ui('，登录暂不可用。')}</p>}
  </div>;
  // Keep the menu in the mobile navigation dialog's accessible subtree, without a second modal.
  return createPortal(menu, triggerRef.current?.closest('[role="dialog"]') || document.body);
}

export default function SidebarAccount({ compact = false, mobile = false, user, onSignIn, onSignOut, onAccountSettings, onAdmin, onPlus, plusSummary = null, accountPending = false }) {
  const [open, setOpen] = useState(false), trigger = useRef(null), id = useId();
  const label = accountPending ? ui('正在检查账号状态') : user ? ui('账户与设置') : ui('登录图研');
  function close(restoreFocus, pointer = false) {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true, focusVisible: !pointer });
  }
  const button = <button type="button" ref={trigger} className={mobile ? 'tw-mobile-account' : compact ? 'tw-rail-control tw-rail-account' : 'tw-account'} onClick={event => {
    if (!user && onSignIn && !accountPending) return onSignIn();
    if (open && event.detail > 0) event.currentTarget.blur();
    setOpen(value => !value);
  }} aria-label={label} aria-haspopup={!user && onSignIn ? 'dialog' : 'menu'} aria-expanded={open} aria-controls={open ? id : undefined}>
    {mobile ? <Settings size={25} aria-hidden="true" /> : <img src={user?.image || defaultAvatarUrl} alt="" />}{!compact && !mobile && <><span><strong>{user?.name || visibleAccountEmail(user?.email) || (user ? ui('图研用户') : (accountPending ? ui('正在检查账号状态') : ui('登录图研')))}</strong></span>{user && <MoreHorizontal size={19} aria-hidden="true" />}</>}
  </button>;
  return <>{compact ? <SidebarTooltip label={label} disabled={open}>{button}</SidebarTooltip> : button}{open && <AccountPopover id={id} triggerRef={trigger} compact={compact} user={user} onClose={close} onSignIn={onSignIn} onSignOut={onSignOut} onAccountSettings={onAccountSettings} onAdmin={onAdmin} onPlus={onPlus} plusSummary={plusSummary} accountPending={accountPending} />}</>;
}
