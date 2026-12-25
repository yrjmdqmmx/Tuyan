import { ui } from '../lib/siteText.js';
import { useId, useRef, useState } from 'react';
import { PanelLeft, Search, Images, Plus, Boxes, ChartNoAxesColumn, BookOpen } from 'lucide-react';
import { logoUrl } from '../config.js';
import SidebarTooltip, { searchShortcut } from './SidebarTooltip.jsx';
import ResourcePopover from './ResourcePopover.jsx';
import SidebarAccount from './SidebarAccount.jsx';
import TashanLogo from './TashanLogo.jsx';

export default function TaskSidebarRail({ onGallery, onExpand, onSearch, onCreate, onModels, onNavigate, onSignIn, onSignOut, onAccountSettings, onAdmin, onPlus, plusSummary = null, accountPending = false, user, page }) {
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const resourcesTrigger = useRef(null), resourcesId = useId();
  function closeResources(restoreFocus) {
    setResourcesOpen(false);
    if (restoreFocus) resourcesTrigger.current?.focus({ preventScroll: true });
  }
  return <aside className="tw-rail" aria-label={ui("快捷导航")}>
    <div className="tw-rail-brand">
      <img src={logoUrl} alt={ui("图研")} />
      <SidebarTooltip label={ui("展开侧边栏")}><button type="button" className="tw-rail-control" onClick={onExpand} aria-label={ui("展开侧边栏")} data-sidebar-toggle="expand"><PanelLeft size={20} aria-hidden="true" /></button></SidebarTooltip>
    </div>
    <nav className="tw-rail-navigation" aria-label={ui("常用功能")}>
      <SidebarTooltip label={ui("搜索")} shortcut={searchShortcut()}><button type="button" className="tw-rail-control" onClick={onSearch} aria-label={ui("搜索")} data-workspace-search><Search size={20} aria-hidden="true" /></button></SidebarTooltip>
      <SidebarTooltip label={ui("新建任务")}><button type="button" className="tw-rail-control" onClick={onCreate} aria-label={ui("新建任务")}><Plus size={21} aria-hidden="true" /></button></SidebarTooltip>
      <SidebarTooltip label={ui("参考图库")}><button type="button" className="tw-rail-control" onClick={onGallery} aria-label={ui("参考图库")} aria-haspopup="dialog"><Images size={20} aria-hidden="true" /></button></SidebarTooltip>
      <SidebarTooltip label={ui("模型管理")}><button type="button" className="tw-rail-control" onClick={onModels} aria-label={ui("模型管理")} aria-current={page === 'models' ? 'page' : undefined}><Boxes size={20} aria-hidden="true" /></button></SidebarTooltip>
      <SidebarTooltip label={ui("排行榜")}><button type="button" className="tw-rail-control" onClick={() => onNavigate('leaderboard')} aria-label={ui("排行榜")} aria-current={page === 'leaderboard' ? 'page' : undefined}><ChartNoAxesColumn size={20} aria-hidden="true" /></button></SidebarTooltip>
      <SidebarTooltip label={ui("他山科研生态")}><button type="button" className="tw-rail-control" onClick={() => onNavigate('ecosystem')} aria-label={ui("他山科研生态")} aria-current={page === 'ecosystem' ? 'page' : undefined}><TashanLogo /></button></SidebarTooltip>
      <SidebarTooltip label={ui("资源与帮助")} disabled={resourcesOpen}><button type="button" className="tw-rail-control" ref={resourcesTrigger} onClick={() => setResourcesOpen(open => !open)} aria-label={ui("资源与帮助")} aria-haspopup="menu" aria-expanded={resourcesOpen} aria-controls={resourcesOpen ? resourcesId : undefined}><BookOpen size={20} aria-hidden="true" /></button></SidebarTooltip>
    </nav>
    <SidebarAccount compact user={user} onSignIn={onSignIn} onSignOut={onSignOut} onAccountSettings={onAccountSettings} onAdmin={onAdmin} onPlus={onPlus} plusSummary={plusSummary} accountPending={accountPending} />
    {resourcesOpen && <ResourcePopover id={resourcesId} triggerRef={resourcesTrigger} onClose={closeResources} onNavigate={onNavigate} />}
  </aside>;
}
