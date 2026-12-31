import { globalBuild, globalLinks, legalLinks, resolveSiteEdition, supportEmail } from '../lib/siteEdition.js';
import { createContext, useContext, useState } from 'react';
import { createPortal } from 'react-dom';

const FooterTarget = createContext(null);

export function WorkspaceFooterSlot({ activeCanvas = false }) {
  const frame = useContext(FooterTarget);
  return frame && <div className="tw-footer-slot" data-canvas={activeCanvas || undefined} hidden={frame.globalSite && activeCanvas} ref={frame.setTarget} />;
}

export default function WorkspaceFrame({ children, origin = globalThis.location?.origin }) {
  const [target, setTarget] = useState(null);
  const international = resolveSiteEdition(origin) === 'global';
  const footer = globalBuild || international ? <footer role="contentinfo" className="icp-footer global-footer">
    <span>© 2026 Ningbo Topology Technology Co., Ltd. · Tuyan</span>
    <nav aria-label="Company and policies" className="filing-links">
      {(globalBuild ? globalLinks : legalLinks).map(([path, title]) => <a key={path} href={path}>{title}</a>)}
      <a href={`mailto:${supportEmail}`}>{supportEmail}</a>
    </nav>
  </footer> : <footer role="contentinfo" className="icp-footer">
      <span>© 2026 宁波拓扑学科技有限公司</span>
      <div className="filing-links">
        <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">浙ICP备2026071869号-3</a>
        <a href="https://beian.mps.gov.cn/#/query/webSearch?code=33020302002351" target="_blank" rel="noopener noreferrer">
          <img src="/mps-beian.png" alt="" width="16" height="16" />
          浙公网安备33020302002351号
        </a>
        <a href="/terms-of-service.html">服务条款</a>
        <a href="/privacy-policy.html">隐私政策</a>
        <a href="/membership-terms.html">付费与退款</a>
        <a href="mailto:dingyi@tuyansci.cn">内容安全举报：dingyi@tuyansci.cn</a>
      </div>
    </footer>;
  const enabled = international || origin === 'https://tuyansci.cn';
  return <div className="tw-app-frame">
    <div className="tw-app-content"><FooterTarget.Provider value={enabled ? { setTarget, globalSite:international } : null}>{children}</FooterTarget.Provider></div>
    {enabled && (target ? createPortal(footer, target) : footer)}
  </div>;
}
