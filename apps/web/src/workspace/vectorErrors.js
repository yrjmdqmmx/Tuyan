// ApiError carries the gateway payload in details. Job snapshots can instead
// contain the business code in the error message.
export function vectorErrorMessage(error) {
  const details=error?.details || error;
  const code=details?.businessCode || details?.code || error?.businessCode;
  const message=String(error?.message || error?.error || (typeof error==='string'?error:''));
  if(code==='PLOT_WORKER_BUSY'||message.includes('PLOT_WORKER_BUSY'))return '绘图执行器繁忙，请稍后再试。无需修改代码。';
  if(code==='TIKZ_UNAVAILABLE'||message.includes('TIKZ_UNAVAILABLE'))return 'TikZ 编译已下线。请改用 ELK JSON、Graphviz DOT 或 Mermaid 语法，也可在本地编译后导入 SVG。';
  if(code==='VECTOR_ENGINE_CONFLICT'||message.includes('VECTOR_ENGINE_CONFLICT'))return '所选引擎与图型或输入源码不兼容，请改选自动或匹配的引擎和图型。';
  return '';
}
