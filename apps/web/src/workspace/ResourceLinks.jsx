import { ui } from '../lib/siteText.js';
import { globalSite, legalLinks } from '../lib/siteEdition.js';
import { BookOpen, Bot, ExternalLink, GraduationCap, History, LayoutTemplate, Mail, MessageSquare } from 'lucide-react';
import { appPath } from '../appPaths.js';
import { RESOURCE_LINKS } from './workspaceNavigationIndex.js';

const RESOURCE_ICONS = {
  templates: LayoutTemplate,
  guide: BookOpen,
  agents: Bot,
  feedback: MessageSquare,
  contact: Mail,
  changelog: History,
};

export default function ResourceLinks({ onNavigate, menu = false, id, onDismiss, page }) {
  const item = menu ? { role: 'menuitem', tabIndex: -1 } : {};
  return <nav id={id} className="tw-resource-links" role={menu ? 'menu' : undefined} aria-label={ui("资源与帮助")}>
    {RESOURCE_LINKS.map(({id:resourceId,name:label,target}) => {
      const Icon = RESOURCE_ICONS[resourceId] || BookOpen;
      return <button type="button" key={resourceId} {...item} aria-current={page === target.page ? 'page' : undefined} onClick={() => onNavigate(target.page)}>
        <Icon className="tw-resource-icon" size={17} aria-hidden="true" />
        <span>{label}</span>
      </button>;
    })}
    <a {...item} href="https://openacad.xyz/" target="_blank" rel="noopener noreferrer" onClick={onDismiss}><GraduationCap className="tw-resource-icon" size={17} aria-hidden="true" /><span>OpenAcad</span><ExternalLink className="tw-resource-external" size={13} aria-hidden="true" /></a>
    <a {...item} href="https://github.com/yrjmdqmmx/Tuyan" target="_blank" rel="noopener noreferrer" onClick={onDismiss}><img className="tw-resource-icon" src={appPath('/brand/github-invertocat.svg')} alt="" aria-hidden="true" /><span>GitHub</span><ExternalLink className="tw-resource-external" size={13} aria-hidden="true" /></a>
    {globalSite && legalLinks.map(([href,title]) => <a key={href} {...item} href={href} target="_blank" rel="noopener noreferrer" onClick={onDismiss}>
      <BookOpen className="tw-resource-icon" size={17} aria-hidden="true"/><span>{title}</span><ExternalLink size={13} aria-hidden="true"/>
    </a>)}
    {!globalSite && <a {...item} className="tw-resource-watcha" aria-label={ui("观猹")} title={ui("去观猹点评图研 Tuyan")} href="https://watcha.cn/products/tu-yan?utm_source=product-badge&utm_content=invite" target="_blank" rel="noopener noreferrer" onClick={onDismiss}><img src={appPath('/brand/watcha-invite-light-500.webp')} width="500" height="108" loading="lazy" decoding="async" alt="" aria-hidden="true" /></a>}
  </nav>;
}
