import { ui } from '../lib/siteText.js';
// ApiError carries the gateway payload in details. Job snapshots can instead
// contain the business code in the error message.
export function vectorErrorMessage(error) {
  const details=error?.details || error;
  const code=details?.businessCode || details?.code || error?.businessCode;
  const message=String(error?.message || error?.error || (typeof error==='string'?error:''));
  if(code==='CAUSAL_DAG_CYCLE'||message.includes('CAUSAL_DAG_CYCLE'))return ui('因果图存在循环，请检查箭头方向并移除回路后再编译。');
  if(code==='PYTHON_RECOMPILE_UNAVAILABLE'||message.includes('PYTHON_RECOMPILE_UNAVAILABLE'))return ui('Python 源码仅供复制或下载。请通过表格列映射重新绘图。');
  if(code==='PLOT_WORKER_BUSY'||message.includes('PLOT_WORKER_BUSY'))return ui('绘图执行器繁忙，请稍后再试。无需修改代码。');
  if(code==='TIKZ_UNAVAILABLE'||message.includes('TIKZ_UNAVAILABLE'))return ui('TikZ 编译已下线。请改用 ELK JSON、Graphviz DOT 或 Mermaid 语法，也可在本地编译后导入 SVG。');
  if(code==='VECTOR_ENGINE_CONFLICT'||message.includes('VECTOR_ENGINE_CONFLICT'))return ui('所选引擎与图型或输入源码不兼容，请改选自动或匹配的引擎和图型。');
  if(error?.status===429||Number(code)===429){
    const value=details?.retryAfterSeconds??details?.details?.retryAfterSeconds??error?.retryAfter??error?.headers?.get?.('Retry-After')??error?.headers?.['Retry-After'];
    const seconds=Number.isFinite(Number(value))?Number(value):(Date.parse(value)-Date.now())/1000;
    if(seconds>0&&Number.isFinite(seconds))return ui('操作过于频繁，请')+Math.ceil(seconds)+ui(' 秒后重试。');
  }
  return '';
}
