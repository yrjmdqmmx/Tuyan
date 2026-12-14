import { normalize } from '../lib/normalizeSearch.js';
import { PATHS, isFormalTask, taskHasContent } from './workspaceState.js';

/**
 * @typedef {{ page?: string, view?: string, tool?: string, path?: string, panel?: string, section?: string, journalId?: string, composer?: string }} SearchTarget
 * @typedef {{ id: string, name: string, group: string, description: string, aliases: string[], keywords: string[], admin?: boolean, target: SearchTarget }} SearchEntry
 */

// Navigation only. Never put execution, creation, import, or save callbacks here.
// ResourceLinks uses the same page list so navigation and search cannot drift.
/** @type {SearchEntry[]} */
export const RESOURCE_ENTRIES = [
  { id:'guide', name:'使用教程', group:'功能', description:'了解绘图、材料、模型和结果操作', aliases:['帮助','指南','新手入门','教程','help'], keywords:['怎么用','说明','操作流程'] },
  { id:'agents', name:'智能体接入', group:'工具', description:'查看 MCP 与技能的接入说明', aliases:['MCP','Agent','AI 接入','Skills','技能'], keywords:['接口','自动化','Claude','Codex','ChatGPT'] },
  { id:'feedback', name:'意见反馈', group:'功能', description:'打开问题与建议反馈表', aliases:['反馈','报错','bug','建议'], keywords:['故障','问题','改进'] },
  { id:'contact', name:'联系作者', group:'功能', description:'查看作者联系方式', aliases:['联系我们','作者','客服'], keywords:['合作','联系'] },
  { id:'mini-program', page:'miniprogram', name:'微信小程序', group:'功能', description:'查看图研小程序入口', aliases:['小程序','微信','WeChat'], keywords:['手机','扫码'] },
  { id:'changelog', name:'更新日志', group:'功能', description:'查看版本变化与更新说明', aliases:['版本记录','更新记录','changelog'], keywords:['发布','版本','新功能'] },
].map(({ page, ...entry }) => ({ ...entry, target:{page:page || entry.id} }));


export function indexSearchTasks(tasks, extraTerms = undefined) {
  return tasks.filter(taskHasContent).map(task => ({
    id:task.id, name:task.title, group:isFormalTask(task) ? '任务' : '草稿', archived:task.archived || task.deleted, updatedAt:task.updatedAt || 0,
    text:normalize([task.title, ...(extraTerms?.(task) || []), ...task.runs.map(run => run.input.text), ...Object.values(task.branches).flatMap(branch => [branch.draft.text,...Object.values(branch.refinements).map(draft => draft.text)])].join(' ')),
    description:`${task.deleted ? '旧版移除 · ' : `${task.archived ? '已归档 · ' : ''}${task.done ? '已搞定 · ' : ''}`}${PATHS[task.path]} · ${isFormalTask(task) ? `${task.runs.length} 次执行` : task.activeRunId ? '正在确认提交' : '尚未正式提交'}`, target:{taskId:task.id},
  })).sort((a,b) => b.updatedAt - a.updatedAt);
}
