import { ui } from '../lib/siteText.js';
import { PATHS, isFormalTask, taskHasContent } from './workspaceState.js';

// The menu owns the destinations. Search adds its aliases and full-text
// indexing only when opened, so browsing records never scans draft contents.
export const RESOURCE_LINKS = [
  ['guide', ui('使用教程')],
  ['agents', ui('智能体接入')],
  ['feedback', ui('意见反馈')],
  ['contact', ui('联系作者')],
  ['changelog', ui('更新日志')],
].map(([id, name, page = id]) => ({ id, name, target: { page } }));

export function taskRecords(tasks, searchText = null) {
  return tasks.filter(taskHasContent).map(task => ({
    id:task.id, name:task.title, group:isFormalTask(task) ? ui('任务') : ui('草稿'), archived:task.archived || task.deleted, updatedAt:task.updatedAt || 0,
    ...(searchText && {text:searchText(task)}),
    description:`${task.deleted ? ui('旧版移除 · ') : `${task.archived ? ui('已归档 · ') : ''}${task.done ? ui('已搞定 · ') : ''}`}${PATHS[task.path]} · ${isFormalTask(task) ? `${task.runs.length} ${ui('次执行')}` : task.activeRunId ? ui('正在确认提交') : ui('尚未正式提交')}`, target:{taskId:task.id},
  })).sort((a,b) => b.updatedAt - a.updatedAt);
}
