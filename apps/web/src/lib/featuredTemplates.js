import { ui } from './siteText.js';
import {appPath} from '../appPaths.js'
export const FEATURED_TEMPLATE_REFERENCE_IDS = Object.freeze([
  'journal_pcbi.1011436.g001',
  'journal_pbio.2003779.g001',
  'journal_pcbi.1005857.g009',
  'journal_pcbi.1013027.g001',
  'journal_pone.0242453.g005',
  'journal_pbio.1002128.g001',
])

export const FEATURED_TEMPLATES = Object.freeze([
  Object.freeze({
    id: 'multi-agent-method',
    sourceReferenceId: 'journal_pcbi.1011436.g001',
    category: 'method_framework',
    figureTypeId: 'method_framework',
    title: ui('多智能体方法框架'),
    summary: ui('把规划、检索、生成与评审串成一条可复现的研究主线。'),
    methodContent: ui('研究目标为【目标】，输入为【论文、数据或其他材料】。\n从左到右依次画出检索、规划、生成与评审模块，分别标出【各模块的输入与产出】。\n用回路线表示评审意见返回生成模块，终点为【最终成果】。'),
    caption: ui('图 1：检索、规划、生成与评审协作的多智能体方法框架。'),
    negativePrompt: ui('避免装饰性背景、无意义图标、过密文字、模糊箭头、重复模块和无法辨认的小字号。'),
  }),
  Object.freeze({
    id: 'experiment-reconstruction',
    sourceReferenceId: 'journal_pbio.2003779.g001',
    category: 'workflow',
    figureTypeId: 'workflow',
    title: ui('实验与重建流程'),
    summary: ui('清楚交代采集、预处理、优化、重建与评估的先后关系。'),
    methodContent: ui('实验对象为【样本】，采集方式为【方法】。\n按采集、预处理、迭代优化、重建与评估排列各阶段，标注【每一步的关键条件和输出】。\n用回环表示优化迭代，在终点并排展示重建结果和【评估指标】。'),
    caption: ui('图 1：从样本采集、迭代优化到结果重建与评估的完整流程。'),
    negativePrompt: ui('避免跳过关键步骤、箭头方向冲突、阶段编号错乱、结果与输入混排以及过度立体化装饰。'),
  }),
  Object.freeze({
    id: 'molecular-mechanism',
    sourceReferenceId: 'journal_pcbi.1005857.g009',
    category: 'mechanism',
    figureTypeId: 'mechanism',
    title: ui('机制与分子通路'),
    summary: ui('突出刺激、受体、信号级联与细胞表型之间的因果链。'),
    methodContent: ui('绘制【外源刺激】通过【膜受体】调控【细胞表型】的机制图。\n按细胞膜、胞质和细胞核分区，依次放置【受体复合物】、【信号分子】与【转录因子】。\n用箭头和抑制线区分激活与抑制，标注【已验证的干预节点】。'),
    caption: ui('图 1：外源刺激经受体和信号级联调控细胞表型的分子机制。'),
    negativePrompt: ui('避免分子名称拼写错误、激活抑制符号混用、细胞区室边界不清、通路回路无来源和写实器官背景。'),
  }),
  Object.freeze({
    id: 'model-architecture',
    sourceReferenceId: 'journal_pcbi.1013027.g001',
    category: 'system_architecture',
    figureTypeId: 'neural_architecture',
    title: ui('模型架构总览'),
    summary: ui('用输入、编码、融合、预测和训练目标呈现完整计算路径。'),
    methodContent: ui('模型用于【预测任务】，输入包括【模态和维度】。\n并列展示各模态编码器，再连接【融合模块】、共享骨干和【任务输出】。\n在连接线上标注张量尺寸，用虚线区分仅训练时使用的损失函数和监督信号。'),
    caption: ui('图 1：多模态编码、跨模态融合与多任务预测的模型架构。'),
    negativePrompt: ui('避免伪代码大段堆叠、张量尺寸矛盾、训练与推理路径混淆、模块重复以及渐变文字低对比。'),
  }),
  Object.freeze({
    id: 'system-memory',
    sourceReferenceId: 'journal_pone.0242453.g005',
    category: 'system_architecture',
    figureTypeId: 'system_architecture',
    title: ui('系统与记忆架构'),
    summary: ui('展示在线请求、短期上下文、长期记忆与检索更新闭环。'),
    methodContent: ui('系统接收【用户请求】，输出【响应类型】。\n主路径依次连接请求编排、上下文组装、工具调用和结果校验。短期上下文与【长期记忆库】分层放置。\n标明检索方向、【写回条件】和校验后的更新路径。'),
    caption: ui('图 1：短期上下文、长期记忆、工具调用与校验写回组成的系统架构。'),
    negativePrompt: ui('避免把密钥画入存储层、读写箭头含义不明、在线离线流程混杂、数据库图标滥用和无权限边界。'),
  }),
  Object.freeze({
    id: 'statistical-comparison',
    sourceReferenceId: 'journal_pbio.1002128.g001',
    category: 'data_stat',
    figureTypeId: 'comparison',
    title: ui('统计对比面板'),
    summary: ui('把总体指标、分组差异、置信区间与显著性放在同一视图。'),
    methodContent: ui('比较【分组】在【数据集】上的【指标与单位】。\n主面板展示分组均值和置信区间，辅助面板展示重复实验的分布与随样本量的变化。\n各面板沿用一致的分组配色，仅按给定数据标注样本量、统计检验和显著性。'),
    caption: ui('图 1：三种方法在不同数据集、样本规模与重复实验中的统计比较。'),
    negativePrompt: ui('避免截断纵轴夸大差异、缺失误差线、颜色含义不一致、三维柱状图、过多小数位和未解释的显著性符号。'),
  }),
])

export function featuredTemplateRequest() {
  return { referenceIds: FEATURED_TEMPLATE_REFERENCE_IDS }
}

export function attachFeaturedTemplateImages(references = []) {
  const exact = references.length === FEATURED_TEMPLATE_REFERENCE_IDS.length
    && references.every((reference, index) => reference?.id === FEATURED_TEMPLATE_REFERENCE_IDS[index])
  return FEATURED_TEMPLATES.map((template, index) => ({
    ...template,
    imageUrl: exact ? String((references[index]?.localPreviewUrl ? appPath(references[index].localPreviewUrl) : '') || references[index]?.imageUrl || references[index]?.image_url || '') : '',
    previewUrl: exact && references[index]?.localPreviewUrl === `/reference-library/${template.sourceReferenceId.replace('journal_', '')}.png`
      ? appPath(`/reference-library/previews/${template.sourceReferenceId.replace('journal_', '')}.webp`) : '',
    attribution: references[index]?.license?.attribution || references[index]?.attribution || '',
    sourceUrl: references[index]?.paper?.sourceUrl || '',
    licenseUrl: references[index]?.license?.url || '',
    imageState: exact && (references[index]?.imageUrl || references[index]?.image_url) ? 'ready' : 'fallback',
  }))
}
