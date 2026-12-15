import { PATHS, isFormalTask, taskHasContent } from './workspaceState.js';

// The menu owns the destinations. Search adds its aliases and full-text
// indexing only when opened, so browsing records never scans draft contents.
export const RESOURCE_LINKS = [
  ['guide', '使用教程'],
  ['agents', '智能体接入'],
  ['feedback', '意见反馈'],
  ['contact', '联系作者'],
  ['mini-program', '微信小程序', 'miniprogram'],
  ['changelog', '更新日志'],
].map(([id, name, page = id]) => ({ id, name, target: { page } }));

export function taskRecords(tasks, searchText = null) {
  return tasks.filter(taskHasContent).map(task => ({
    id:task.id, name:task.title, group:isFormalTask(task) ? '任务' : '草稿', archived:task.archived || task.deleted, updatedAt:task.updatedAt || 0,
    ...(searchText && {text:searchText(task)}),
    description:`${task.deleted ? '旧版移除 · ' : `${task.archived ? '已归档 · ' : ''}${task.done ? '已搞定 · ' : ''}`}${PATHS[task.path]} · ${isFormalTask(task) ? `${task.runs.length} 次执行` : task.activeRunId ? '正在确认提交' : '尚未正式提交'}`, target:{taskId:task.id},
  })).sort((a,b) => b.updatedAt - a.updatedAt);
}
