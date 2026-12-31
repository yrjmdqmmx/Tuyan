import { sci } from '../i18n/scientificTools.js';
import { PUBLICATION_PALETTES } from '@paperbanana/api/publication-palettes';

export const categories = {
  'graphical-abstract': sci("图文摘要"), 'process-steps': sci("步骤流程"), comparison: sci("方案对比"),
  timeline: sci("时间线"), hierarchy: sci("层级关系"), 'key-metrics': sci("核心指标"),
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
  template('discovery','graphical-abstract','steps',sci("问题、方法与发现"),sci("肿瘤微环境中的免疫应答"),sci("单细胞转录组与组织成像的联合分析"),'cell',[
    ['tumour',sci("研究问题"),sci("免疫细胞在何处分布？")],['cell-nuclei',sci("研究方法"),sci("配准细胞与组织切片")],['chart-scatter',sci("核心发现"),sci("空间分布与细胞亚群")],
  ]),
  template('translation','graphical-abstract','row',sci("从技术创新到应用"),sci("微流控平台的设计与应用"),sci("从样本处理到床旁检测"),'nature',[
    ['droplets',sci("背景"),sci("微量样本的分离需求")],['chip',sci("创新"),sci("芯片内集成捕获与检测")],['stethoscope',sci("应用前景"),sci("临床样本快速筛查")],
  ]),
  template('protocol','process-steps','steps',sci("四步实验流程"),sci("细胞荧光成像与定量分析"),sci("Fluorescence imaging  ·  Ca²⁺  ·  α / β 双通道  ·  距离 μm  ·  均值 ± SD"),'nature',[
    ['petri',sci("制备样本"),sci("CO₂ 培养与固定")],['antibody',sci("荧光标记"),sci("标记 α 与 β 蛋白")],['microscope',sci("图像采集"),sci("校准像素尺寸（μm）")],['chart-bar',sci("定量分析"),sci("汇总均值 ± SD")],
  ]),
  template('validation','process-steps','stairs',sci("样本到验证路线"),sci("多孔材料结构与性能"),sci("制备、表征、建模与独立验证"),'classic',[
    ['flask',sci("样本制备"),sci("控制反应条件")],['lattice',sci("结构表征"),sci("测定晶格参数")],['neural-network',sci("性能建模"),sci("拟合结构与性能关系")],['circle-check',sci("独立验证"),sci("评估模型误差")],
  ]),
  template('control','comparison','compare',sci("实验组与对照组"),sci("细胞处理方案对照"),sci("相同培养条件下比较干预因素"),'lancet',[
    ['pipette',sci("实验组"),sci("加入目标化合物，记录细胞形态与荧光信号")],['droplet',sci("对照组"),sci("加入等体积溶剂，记录细胞形态与荧光信号")],
  ]),
  template('methods','comparison','row',sci("多方法特性对照"),sci("蛋白质检测方法对照"),sci("比较检测对象与读出方式"),'science',[
    ['antibody',sci("免疫印迹"),sci("蛋白条带与分子量")],['microscope',sci("免疫荧光"),sci("亚细胞定位与分布")],['mass-spectrum',sci("质谱分析"),sci("肽段鉴定与定量")],
  ]),
  template('milestones','timeline','timeline',sci("研究里程碑"),sci("研究计划与里程碑"),sci("按研究阶段记录关键交付物"),'classic',[
    ['books',sci("立项"),sci("文献检索与研究设计")],['clipboard-data',sci("采集"),sci("样本登记与质量控制")],['chart-line',sci("分析"),sci("统计建模与结果核验")],['article',sci("发表"),sci("整理图表与撰写论文")],
  ]),
  template('follow-up','timeline','axis',sci("临床随访进度"),sci("队列随访时间线"),sci("连续记录结局与暴露因素"),'cell',[
    ['users',sci("基线"),sci("登记入组信息")],['blood-pressure-monitor',sci("初次随访"),sci("测量生理指标")],['stethoscope',sci("复诊"),sci("复核临床记录")],['report-analytics',sci("末次随访"),sci("核对研究终点")],
  ]),
  template('scales','hierarchy','column',sci("多尺度机制分层"),sci("从组织到分子"),sci("组织结构与细胞信号的层级关系"),'nature',[
    ['tissue',sci("组织层"),sci("组织微环境与胞外基质")],['cell',sci("细胞层"),sci("细胞形态与膜受体")],['protein',sci("分子层"),sci("受体构象与配体结合")],
  ]),
  template('taxonomy','hierarchy','tree',sci("研究体系分类树"),sci("实验数据分类体系"),sci("按数据来源归档"),'classic',[
    ['database',sci("数据资源"),sci("研究数据库")],['dna',sci("序列"),sci("核酸与氨基酸")],['microscope',sci("影像"),sci("细胞显微图像")],['ecg',sci("信号"),sci("生理时间序列")],
  ]),
  template('measurements','key-metrics','row',sci("实验指标概览"),sci("材料表征指标"),sci("统一实验条件下的测量结果"),'science',[
    ['nanoparticle',sci("粒径"),sci("平均直径")],['chart-histogram',sci("分散性"),sci("多分散指数")],['circuit-voltmeter',sci("表面电势"),sci("Zeta 电位")],
  ]),
  template('cohort','key-metrics','grid',sci("队列与性能看板"),sci("研究队列与模型性能"),sci("独立验证集"),'lancet',[
    ['users',sci("入组人数"),sci("研究队列")],['medical-sample',sci("有效样本"),sci("质控后纳入")],['target',sci("灵敏度"),sci("真阳性率")],['chart-cohort',sci("特异度"),sci("真阴性率")],
  ]),
];
