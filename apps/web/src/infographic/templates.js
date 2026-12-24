import { PUBLICATION_PALETTES } from '@paperbanana/api/publication-palettes';

export const categories = {
  'graphical-abstract': '图文摘要', 'process-steps': '步骤流程', comparison: '方案对比',
  timeline: '时间线', hierarchy: '层级关系', 'key-metrics': '核心指标',
};
export const palettes = [
  ...PUBLICATION_PALETTES.filter(p => ['nature','science','cell','lancet'].includes(p.id)),
  { id:'classic', label:'Classic Academic', colors:['#233F59','#477481','#926139','#644D6E','#486853'] },
];

// All values are user-supplied. In particular a blank metric has no default.
function template(id, category, layout, name, title, subtitle, theme, rows) {
  const items = rows.map(([icon,label,desc]) => ({icon,label,desc,value:''}));
  return { id, category, layout, name, spec:{version:1,template:id,title,subtitle,theme,items} };
}
export const templates = [
  template('discovery','graphical-abstract','steps','问题、方法与发现','肿瘤微环境中的免疫应答','单细胞转录组与组织成像的联合分析','cell',[
    ['tumour','研究问题','免疫细胞在何处分布？'],['cell-nuclei','研究方法','配准细胞与组织切片'],['chart-scatter','核心发现','空间分布与细胞亚群'],
  ]),
  template('translation','graphical-abstract','row','从技术创新到应用','微流控平台的设计与应用','从样本处理到床旁检测','nature',[
    ['droplets','背景','微量样本的分离需求'],['chip','创新','芯片内集成捕获与检测'],['stethoscope','应用前景','临床样本快速筛查'],
  ]),
  template('protocol','process-steps','steps','四步实验流程','细胞荧光成像与定量分析','Fluorescence imaging  ·  Ca²⁺  ·  α / β 双通道  ·  距离 μm  ·  均值 ± SD','nature',[
    ['petri','制备样本','CO₂ 培养与固定'],['antibody','荧光标记','标记 α 与 β 蛋白'],['microscope','图像采集','校准像素尺寸（μm）'],['chart-bar','定量分析','汇总均值 ± SD'],
  ]),
  template('validation','process-steps','stairs','样本到验证路线','多孔材料结构与性能','制备、表征、建模与独立验证','classic',[
    ['flask','样本制备','控制反应条件'],['lattice','结构表征','测定晶格参数'],['neural-network','性能建模','拟合结构与性能关系'],['circle-check','独立验证','评估模型误差'],
  ]),
  template('control','comparison','compare','实验组与对照组','细胞处理方案对照','相同培养条件下比较干预因素','lancet',[
    ['pipette','实验组','加入目标化合物，记录细胞形态与荧光信号'],['droplet','对照组','加入等体积溶剂，记录细胞形态与荧光信号'],
  ]),
  template('methods','comparison','row','多方法特性对照','蛋白质检测方法对照','比较检测对象与读出方式','science',[
    ['antibody','免疫印迹','蛋白条带与分子量'],['microscope','免疫荧光','亚细胞定位与分布'],['mass-spectrum','质谱分析','肽段鉴定与定量'],
  ]),
  template('milestones','timeline','timeline','研究里程碑','研究计划与里程碑','按研究阶段记录关键交付物','classic',[
    ['books','立项','文献检索与研究设计'],['clipboard-data','采集','样本登记与质量控制'],['chart-line','分析','统计建模与结果核验'],['article','发表','整理图表与撰写论文'],
  ]),
  template('follow-up','timeline','axis','临床随访进度','队列随访时间线','连续记录结局与暴露因素','cell',[
    ['users','基线','登记入组信息'],['blood-pressure-monitor','初次随访','测量生理指标'],['stethoscope','复诊','复核临床记录'],['report-analytics','末次随访','核对研究终点'],
  ]),
  template('scales','hierarchy','column','多尺度机制分层','从组织到分子','组织结构与细胞信号的层级关系','nature',[
    ['tissue','组织层','组织微环境与胞外基质'],['cell','细胞层','细胞形态与膜受体'],['protein','分子层','受体构象与配体结合'],
  ]),
  template('taxonomy','hierarchy','tree','研究体系分类树','实验数据分类体系','按数据来源归档','classic',[
    ['database','数据资源','研究数据库'],['dna','序列','核酸与氨基酸'],['microscope','影像','细胞显微图像'],['ecg','信号','生理时间序列'],
  ]),
  template('measurements','key-metrics','row','实验指标概览','材料表征指标','统一实验条件下的测量结果','science',[
    ['nanoparticle','粒径','平均直径'],['chart-histogram','分散性','多分散指数'],['circuit-voltmeter','表面电势','Zeta 电位'],
  ]),
  template('cohort','key-metrics','grid','队列与性能看板','研究队列与模型性能','独立验证集','lancet',[
    ['users','入组人数','研究队列'],['medical-sample','有效样本','质控后纳入'],['target','灵敏度','真阳性率'],['chart-cohort','特异度','真阴性率'],
  ]),
];
