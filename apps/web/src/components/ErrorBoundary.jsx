import { ui } from '../lib/siteText.js';
import { Component } from 'react';
import { isChunkLoadError, reloadPage } from '../lib/chunkRecovery.js';
import WorkspaceSkeleton from './WorkspaceSkeleton.jsx';

// Render and lazy-load failures end here instead of blanking the page.
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, reloading: false };
    this.reload = this.reload.bind(this);
    this.reset = this.reset.bind(this);
  }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) { this.props.onError?.(error, info); if (!this.props.onError) console.error(error, info?.componentStack || ''); }
  componentDidUpdate(previous) {
    if (this.state.error && previous.resetKey !== this.props.resetKey) this.setState({ error: null });
  }
  reload() { this.setState({ reloading: true }); void reloadPage(this.props.reload); }
  reset() { this.setState({ error: null }); this.props.onReset?.(); }
  render() {
    const { error, reloading } = this.state;
    if (!error) return this.props.children;
    const updated = isChunkLoadError(error);
    const { onReset, resetLabel = ui('返回任务'), className = '' } = this.props;
    return <section className={`app-error ${className}`} role="alert" aria-live="assertive">
      <h2>{updated ? ui('页面已更新') : ui('页面出现问题')}</h2>
      <p>{updated ? ui('请刷新以载入最新版本。') : ui('刷新后可继续使用，本机已保存的草稿不受影响。')}</p>
      <div className="app-error-actions">
        <button type="button" className="app-error-primary" disabled={reloading} onClick={this.reload}>{reloading ? ui('正在重新加载…') : ui('重新加载')}</button>
        {onReset && <button type="button" onClick={this.reset}>{resetLabel}</button>}
      </div>
    </section>;
  }
}

// `variant="workspace"` draws the shared first-screen workbench outline.
export function RouteLoading({ label = ui('正在载入…'), variant }) {
  if (variant === 'workspace') return <WorkspaceSkeleton label={label} />;
  return <div className="app-route-loading" role="status" aria-live="polite"><span className="app-route-spinner" aria-hidden="true" /><span>{label}</span></div>;
}
