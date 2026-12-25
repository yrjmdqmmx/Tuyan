import { globalSite } from '../lib/siteEdition.js';
import { useEffect, useState } from 'react';
import { appPath, appRelativePath } from '../appPaths.js';
import { resolveWorkspaceLocation } from './workspaceRoutes.js';
import {LeaderboardSessionProvider} from '../components/leaderboardSession.jsx';
import BenchmarkPage from '../components/BenchmarkPage.jsx';
import BenchmarkMethodologyPage from '../components/BenchmarkMethodologyPage.jsx';
import { API_BASE_DEFAULT, PUBLIC_LEADERBOARD_ENABLED } from '../config.js';
import { TranslatedRegion, useAppLocale } from '../components/BenchmarkLocale.jsx';
import LanguageSwitch from '../components/LanguageSwitch.jsx';
import './workspaceLeaderboard.css';

// Reuse the published ranking, filters and evidence views inside the workspace.
// Same-site ranking links navigate here; outbound official sources stay links.
// The leaderboard is fully translated, so it alone offers the English switch.
export default function WorkspaceLeaderboard(props) {
  return <TranslatedRegion><LeaderboardContent {...props}/></TranslatedRegion>;
}
function LeaderboardContent({account, isAdmin, onAdmin, onReturn, navigation, enabled = PUBLIC_LEADERBOARD_ENABLED}) {
  const { locale, t } = useAppLocale();
  const [localPath, setLocalPath] = useState('/leaderboard');
  const path = navigation?.route.leaderboardPath || localPath;
  function setPath(next) { if (navigation) navigation.navigateHref(appPath(next)); else setLocalPath(next); }
  useEffect(() => { document.querySelector('.tw-leaderboard')?.closest('.tw-page')?.scrollTo?.({top:0}); }, [path]);
  function follow(event) {
    const link = event.target.closest('a[href]');
    if (!link || link.target === '_blank' || link.hasAttribute('download') || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin) return;
    const relative = appRelativePath(url.pathname);
    if (relative === '/' && !url.hash && !url.search) {
      event.preventDefault();
      if (!account?.user && path === '/leaderboard/submit-prompt') account?.onSignIn?.(); else onReturn?.();
      return;
    }
    const next = resolveWorkspaceLocation(url);
    // "Try in workbench" links open the model catalog in place; nothing is generated.
    if (!['leaderboard', 'prompt-review', ...(navigation ? ['models'] : [])].includes(next.page)) return;
    // Hash links in the same document keep native scrolling and history.
    if (url.pathname === location.pathname && url.search === location.search && url.hash) return;
    event.preventDefault();
    if (navigation) navigation.navigateHref(url.href); else setLocalPath(next.leaderboardPath);

  }
  return <LeaderboardSessionProvider key={account?.user?.id||'guest'} authEnabled={false} initialSession={account?.user?{user:account.user}:null}><section className="tw-leaderboard" lang={locale} onClick={follow} aria-label={t('科研绘图排行榜')}>
    <nav aria-label={t('排行榜页面')}><button type="button" aria-current={path === '/leaderboard' ? 'page' : undefined} onClick={event => { event.currentTarget.closest('.tw-page')?.scrollTo({ top: 0 }); setPath('/leaderboard'); }}>{t('综合排名')}</button><button type="button" aria-current={path === '/leaderboard/methodology' ? 'page' : undefined} onClick={event => { event.currentTarget.closest('.tw-page')?.scrollTo({ top: 0 }); setPath('/leaderboard/methodology'); }}>{t('评估方法')}</button><button type="button" aria-current={path === '/leaderboard/submit-prompt' ? 'page' : undefined} onClick={event => { event.currentTarget.closest('.tw-page')?.scrollTo({ top: 0 }); setPath('/leaderboard/submit-prompt'); }}>{t('提交评估题')}</button>{isAdmin && <button type="button" onClick={onAdmin}>{t('社区评估题审核')}</button>}{!globalSite && <LanguageSwitch compact/>}</nav>
    {path === '/leaderboard/methodology' ? <BenchmarkMethodologyPage apiBase={API_BASE_DEFAULT} backendMode="gateway" enabled={enabled} showNavigation={false}/> : <BenchmarkPage apiBase={API_BASE_DEFAULT} backendMode="gateway" enabled={enabled} pathname={path} showNavigation={false} embedded/>}
  </section></LeaderboardSessionProvider>;
}
