// Stable English page IDs for navigation, routing and render slots. The
// Chinese values are display names only; they remain accepted as legacy IDs so
// older hosts, saved navigation targets and fixtures keep resolving.
export const WORKSPACE_PAGES = Object.freeze({
  workspace: '任务',
  models: '模型管理',
  account: '账户设置',
  records: '任务记录',
  guide: '使用教程',
  agents: '智能体接入',
  feedback: '意见反馈',
  contact: '联系作者',
  miniprogram: '微信小程序',
  changelog: '更新日志',
  leaderboard: '排行榜',
  'prompt-review': '社区评估题审核',
  admin: '站长页',
  plus: 'Plus 套餐',
  ecosystem: '他山科研生态',
  'not-found': '页面未找到',
});

/** @type {Map<string, string>} */
const LEGACY_PAGE_IDS = new Map(Object.entries(WORKSPACE_PAGES).map(([id, label]) => [label, id]));

/**
 * Returns the stable page ID for an ID or a legacy display name, otherwise null.
 * @param {unknown} value
 * @returns {string | null}
 */
export function workspacePageId(value) {
  if (typeof value !== 'string') return null;
  if (Object.hasOwn(WORKSPACE_PAGES, value)) return value;
  return LEGACY_PAGE_IDS.get(value) || null;
}

export const workspacePageLabel = value => WORKSPACE_PAGES[workspacePageId(value)] || '';

export const PUBLIC_WORKSPACE_PAGES = new Set(['changelog', 'leaderboard', 'guide', 'agents', 'contact', 'miniprogram', 'not-found']);
// Plus is admin-only: wide, routable by `?view=plus`, and never a public page.
export const WIDE_WORKSPACE_PAGES = new Set(['models', 'leaderboard', 'ecosystem', 'admin', 'prompt-review', 'account', 'plus']);
// Only pages whose interface is fully translated follow the English preference.
export const TRANSLATED_WORKSPACE_PAGES = new Set(['leaderboard']);
