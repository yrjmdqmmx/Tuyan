export default function WorkspaceFrame({ children, origin = globalThis.location?.origin }) {
  return <div className="tw-app-frame">
    <div className="tw-app-content">{children}</div>
    {origin === 'https://tuyansci.cn' && <footer className="icp-footer">
      <span>© 2026 宁波拓扑学科技有限公司 · Ningbo Topology Technology Co., Ltd</span>
      <div className="filing-links">
        <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">浙ICP备2026071869号-3</a>
        <a href="https://beian.mps.gov.cn/#/query/webSearch?code=33021202004615" target="_blank" rel="noopener noreferrer">
          <img src="/mps-beian.png" alt="" width="16" height="16" />
          浙公网安备33021202004615号
        </a>
      </div>
    </footer>}
  </div>;
}
