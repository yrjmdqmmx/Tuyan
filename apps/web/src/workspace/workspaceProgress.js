import { ui } from '../lib/siteText.js';
import { generationStageTitle } from './generationProgress.js';

export function elapsedLabel(milliseconds) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  return seconds < 60 ? ui('{s} 秒').replace('{s}', String(seconds))
    : ui('{m} 分 {s} 秒').replace('{m}', String(Math.floor(seconds / 60))).replace('{s}', String(seconds % 60));
}
export function workspaceProgress(job) {
  if (job.status === 'awaiting_provider') return ui('等待渠道恢复，未重新提交');
  const last = job.stages?.at(-1);
  return last ? `${ui('最近进展：')}${generationStageTitle(last)} ${ui('· 执行中，可切换任务')}` : ui('等待执行服务返回进展，可切换任务');
}
