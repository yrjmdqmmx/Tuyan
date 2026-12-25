/// <reference path="../data/journal-aliases.d.ts" />
import { globalSite } from '../lib/siteEdition.js';
import { ui } from '../lib/siteText.js';
import { ECOSYSTEM_TOOLS } from '../ecosystem/catalog.js';
import { JOURNAL_NAMES } from '@paperbanana/api/journal-constants';
import books from '../data/journal-books.json?aliases' with { type: 'json' };
import { normalize } from '../lib/normalizeSearch.js';
import { RESOURCE_LINKS, taskRecords } from './workspaceNavigationIndex.js';
import { savedJournal } from './workspaceJournal.js';

/**
 * @typedef {{ page?: string, view?: string, tool?: string, path?: string, panel?: string, section?: string, journalId?: string, composer?: string }} SearchTarget
 * @typedef {{ id: string, name: string, group: string, description: string, aliases: string[], keywords: string[], admin?: boolean, target: SearchTarget }} SearchEntry
 */

const journalAliases = new Map(Object.entries(JOURNAL_NAMES).map(([id, name]) => [id, [name, ui(name), ...(books[id]?.aliases || [])]]));
const journalTerms = [...journalAliases.values()].flat();
const exactJournal = new Map();
for (const [id, aliases] of journalAliases) for (const alias of aliases) exactJournal.set(normalize(alias), id);

// Full text plus the saved and executed journal names, built only when search opens.
export function indexSearchTasks(tasks) {
  return taskRecords(tasks, task => {
    const ids = new Set([savedJournal(task)?.journalId]);
    for (const { input } of task.runs) ids.add(input.settings?.[input.mode]?.journalSelection?.journalId);
    const journals = [...ids].flatMap(id => journalAliases.get(id) || []);
    return normalize([task.title, ...journals, ...task.runs.map(run => run.input.text), ...Object.values(task.branches).flatMap(branch => [branch.draft.text,...Object.values(branch.refinements).map(draft => draft.text)])].join(' '));
  });
}

// Navigation only. Never put execution, creation, import, or save callbacks here.
const resourceSearch = {
  'guide': { group:'功能', description:ui('了解绘图、材料、模型和结果操作'), aliases:[ui('帮助'),ui('指南'),ui('新手入门'),ui('教程'),'help'], keywords:[ui('怎么用'),ui('说明'),ui('操作流程')] },
  'agents': { group:'工具', description:ui('查看 MCP 与技能的接入说明'), aliases:['MCP','Agent',ui('AI 接入'),'Skills',ui('技能')], keywords:[ui('接口'),ui('自动化'),'Claude','Codex','ChatGPT'] },
  'feedback': { group:'功能', description:ui('打开问题与建议反馈表'), aliases:[ui('反馈'),ui('报错'),'bug',ui('建议')], keywords:[ui('故障'),ui('问题'),ui('改进')] },
  'contact': { group:'功能', description:ui('查看作者联系方式'), aliases:[ui('联系我们'),ui('作者'),ui('客服')], keywords:[ui('合作'),ui('联系')] },
  'changelog': { group:'功能', description:ui('查看版本变化与更新说明'), aliases:[ui('版本记录'),ui('更新记录'),'changelog'], keywords:[ui('发布'),ui('版本'),ui('新功能')] },
};
/** @type {SearchEntry[]} */
export const RESOURCE_ENTRIES = RESOURCE_LINKS.map(link => ({ ...link, ...resourceSearch[link.id] }));

/** @type {SearchEntry[]} */
export const SEARCH_ENTRIES = [
  { id:'png', name:ui('图像创作'), group:'功能', description:ui('进入当前任务的图像创作页面'), aliases:[ui('生成图像'),ui('画图'),ui('AI 绘图'),'PNG',ui('生图')], keywords:[ui('科研绘图'),ui('文生图'),ui('位图')], target:{path:'png'} },
  { id:'svg', name:ui('矢量绘图'), group:'工具', description:ui('进入当前任务的矢量绘图与手工编辑页面'), aliases:['SVG',ui('矢量图'),ui('SVG 编辑器'),ui('手工编辑')], keywords:[ui('矢量编辑'),ui('画布'),ui('图形编辑')], target:{path:'svg'} },
  { id:'models', name:ui('模型管理'), group:'功能', description:ui('浏览模型目录与渠道能力'), aliases:[ui('模型库'),ui('模型目录'),ui('大模型'),'model'], keywords:[ui('厂商'),ui('渠道'),'AI'], target:{page:'models'} },
  { id:'saved-models', name:ui('我的模型'), group:'功能', description:ui('查看已添加的模型'), aliases:[ui('已添加模型'),ui('已保存模型')], keywords:[ui('模型库'),ui('启用'),ui('停用')], target:{page:'models',view:'library'} },
  { id:'connections', name:ui('渠道连接'), group:'工具', description:ui('查看模型连接与 API 密钥配置入口'), aliases:['API Key',ui('API 密钥'),ui('密钥'),ui('渠道配置'),ui('连接管理')], keywords:[ui('供应商'),ui('服务商'),ui('授权'),'TokenDance'], target:{page:'models',view:'connections'} },
  { id:'custom-api', name:ui('自定义 API 与导入'), group:'工具', description:ui('打开自定义 API 配置与导入界面'), aliases:[ui('自定义 API'),ui('API 导入'),ui('自定义接口'),ui('兼容接口')], keywords:['Base URL','JSON',ui('导入配置'),ui('协议')], target:{page:'models',view:'api'} },
  { id:'leaderboard', name:ui('排行榜'), group:'功能', description:ui('查看模型排行与评估'), aliases:[ui('榜单'),ui('排名'),ui('评测'),'benchmark','leaderboard'], keywords:[ui('模型对比'),ui('评分'),ui('评估')] , target:{page:'leaderboard'} },
  { id:'account', name:ui('账户设置'), group:'功能', description:ui('查看个人资料、绘制活动与存储设置'), aliases:[ui('账号设置'),ui('个人中心'),ui('个人资料'),ui('设置'),'profile'], keywords:[ui('头像'),ui('昵称'),ui('邮箱'),ui('绘制活动'),ui('热力图'),ui('同步'),ui('备份'),ui('隐私'),ui('钱包'),'TokenDance'], target:{page:'account'} },
  { id:'model-config', name:ui('模型配置'), group:'工具', description:ui('查看当前任务的模型分工与选项'), aliases:[ui('选择模型'),ui('切换模型'),ui('主模型'),ui('绘图模型'),ui('视觉理解')], keywords:[ui('思考'),ui('推理'),ui('模型设置')], target:{panel:'models'} },
  { id:'drawing-settings', name:ui('绘图设置'), group:'工具', description:ui('查看当前任务的内容规范、画面和生成选项'), aliases:[ui('参数设置'),ui('画面设置'),ui('生成设置')], keywords:[ui('比例'),ui('尺寸'),ui('分辨率'),ui('清晰度'),ui('候选'),ui('评审'),ui('参考图'),ui('图库检索'),ui('普通'),ui('专业')], target:{panel:'settings'} },
  { id:'journals', name:ui('期刊规则'), group:'工具', description:ui('定位到绘图设置中的期刊选择入口'), aliases:[ui('期刊规范'),ui('期刊库'),ui('投稿规范'),'journal'], keywords:[...journalTerms,ui('投稿'),ui('版面'),ui('字体'),ui('线宽'),'DPI'], target:{panel:'settings',section:'journal'} },
  { id:'figure-types', name:ui('图型'), group:'工具', description:ui('定位到绘图设置中的科研图型入口'), aliases:[ui('图型'),ui('图类'),ui('图表类型'),ui('信息图'),'figure type'], keywords:[ui('流程图'),ui('机制图'),ui('示意图'),ui('统计图'),ui('科研图型')], target:{panel:'settings',section:'figure-type'} },
  { id:'optimize', name:ui('优化输入'), group:'工具', description:ui('定位到输入区的优化按钮，点击按钮后才执行'), aliases:[ui('优化提示词'),ui('提示词优化'),ui('润色需求'),'prompt'], keywords:[ui('改写'),ui('绘图要求'),ui('描述优化')], target:{composer:'optimize'} },
  { id:'attachments', name:ui('添加附件'), group:'工具', description:ui('定位到输入区的文件添加入口'), aliases:[ui('上传文件'),ui('上传材料'),ui('附件'),ui('上传 PDF'),ui('上传 PPT')], keywords:[ui('论文'),ui('原材料'),ui('参考图片'),ui('原图'),ui('文档'),'PPTX'], target:{composer:'attachments'} },
  { id:'research-ecosystem', name:ui('他山科研生态'), group:'功能', description:ui('浏览他山收录的科研可视化工具'), aliases:[ui('他山'),ui('科研生态'),ui('科研工具'),'Tashan'], keywords:[ui('数据可视化'),ui('图表'),ui('三维'),ui('数据探索')], target:{page:'ecosystem'} },
  ...ECOSYSTEM_TOOLS.map(tool => ({id:`ecosystem-${tool.id}`, name:tool.name, group:'工具', description:`${tool.engine} · ${tool.description}`, aliases:tool.aliases, keywords:tool.keywords, target:{page:'ecosystem',tool:tool.id}})),
  ...RESOURCE_ENTRIES,
  { id:'plus', name:ui('订阅套餐'), group:'功能', description:ui('查看套餐方案、积分与会员周期'), aliases:[ui('订阅'),ui('会员'),ui('积分'),'Plus',ui('套餐')], keywords:[ui('定价'),ui('价格'),ui('退款'),ui('积分记录')], target:{page:'plus'} },
  { id:'admin', name:ui('站长页'), group:'功能', description:ui('打开站长管理后台'), aliases:[ui('管理后台'),ui('站长后台'),'admin'], keywords:[ui('运营'),ui('管理')], admin:true, target:{page:'admin'} },
  { id:'community-review', name:ui('社区评估题审核'), group:'功能', description:ui('打开社区评估题审核页面'), aliases:[ui('评估题审核'),ui('社区审核')], keywords:[ui('评测'),ui('审核')], admin:true, target:{page:'prompt-review'} },
];

const terms = query => String(query).normalize('NFKC').trim().split(/\s+/).map(normalize).filter(Boolean);
const indexes = SEARCH_ENTRIES.map(entry => ({entry, name:normalize(entry.name), aliases:entry.aliases.map(normalize), text:normalize([entry.name,entry.description,...entry.aliases,...entry.keywords].join(' '))}));

export function searchDestinations(query, {isAdmin = false, plus = false, models = true, settings = true, account = true, pages = true, svg = true, composer = true, optimize = true} = {}) {
  const words = terms(query), exact = normalize(query), journalId = exactJournal.get(exact);
  return indexes.filter(({entry,text}) => (globalSite || entry.id!=='custom-api') && (!entry.admin || isAdmin)
    && (entry.target.page === 'plus' ? plus : true)
    && (entry.target.page === 'models' || entry.target.panel === 'models' ? models : true)
    && (entry.target.panel === 'settings' ? settings : true)
    && (entry.target.page === 'account' ? account : true)
    && (entry.target.path === 'svg' ? svg : true)
    && (entry.target.composer ? composer : true)
    && (entry.target.composer === 'optimize' ? optimize : true)
    && (entry.target.page && !['models','account'].includes(entry.target.page) ? pages : true)
    && words.every(word => text.includes(word)))
    .map(item => journalId && item.entry.id === 'journals'
      ? {score:5,entry:{...item.entry, name:ui(JOURNAL_NAMES[journalId]), description:ui('查看图件规则'), target:{...item.entry.target,journalId}}}
      : {...item, score:!exact ? 0 : item.name === exact ? 4 : item.aliases.includes(exact) ? 3 : item.name.startsWith(exact) ? 2 : item.name.includes(exact) ? 1 : 0})
    .sort((a,b) => b.score - a.score).map(({entry}) => entry);
}

export function searchTasks(index, query, includeArchived = false) {
  const words = terms(query);
  return index.filter(task => (includeArchived || !task.archived) && words.every(word => task.text.includes(word)));
}
