import { ui } from '../lib/siteText.js';
// One loading surface for every first-screen stage (entry chunk, account
// check, workspace host chunk, local draft restore). Each stage renders the
// same outline and only swaps the status text, so the page never jumps
// between unrelated spinners. The shimmer phase follows the page clock so a
// remount between stages continues the sweep instead of restarting it.
const phase = () => `-${Math.round((globalThis.performance?.now?.() || 0) % 1600)}ms`;

export default function WorkspaceSkeleton({ label = ui('正在载入任务工作区…') }) {
  return <div className="app-workspace-skeleton" role="status" aria-live="polite" aria-busy="true" style={{ '--app-skeleton-phase': phase() }}>
    <div className="app-skeleton-side" aria-hidden="true"><i /><b /><b /><b /><em /><b /><b /><b /><i /></div>
    <div className="app-skeleton-main">
      <div className="app-skeleton-top" aria-hidden="true"><i /><b /><span><b /><b /></span></div>
      <div className="app-skeleton-body">
        <b className="app-skeleton-heading" aria-hidden="true" />
        <div className="app-skeleton-composer" aria-hidden="true"><b /><b /><span><i /><i /><i /><em /></span></div>
        <p className="app-skeleton-label">{label}</p>
      </div>
    </div>
  </div>;
}
