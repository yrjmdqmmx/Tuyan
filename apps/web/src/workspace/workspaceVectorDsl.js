import { ui } from '../lib/siteText.js';
import { requestFigure } from './figureP2Request.js';
import { vectorStyle } from './vectorStyle.js';

const topology = new Set(['workflow', 'state_transition', 'system_architecture', 'neural_architecture', 'dataflow', 'causal_dag', 'mechanism']);
const engines = { 'elk-json': 'elk', dot: 'graphviz', smiles: 'smiles' };

// Check the stored language as well as the request. An ELK result compiled
// from Mermaid still has a read-only input. Never route Python to a worker.
export async function compileSource({ version, settings = {}, base, userId }, { engine, content }, signal) {
  if (!Object.hasOwn(engines, engine) || version?.sourceCode?.language !== engine || version.vectorInputSyntax === 'mermaid') {
    throw Error(ui('此生成源码仅供查看、复制和下载。'));
  }
  if (!content?.trim() || new TextEncoder().encode(content).length > 48000 || content.split('\n').length > 500) {
    throw Error(ui('请提供非空源码，最多 48,000 字节或 500 行。'));
  }
  const { figureTypeId } = settings;
  const payload = { engine, content, figureStyle: vectorStyle(settings),
    ...(engine === 'elk-json' && topology.has(figureTypeId) && { figureTypeId }) };
  const result = await requestFigure('compileVectorDsl', base, payload, { signal, accountId: userId });
  if (result.vectorEngineUsed !== engines[engine] || result.sourceCode?.language !== engine || !result.sourceCode.content) {
    throw Error(ui('返回的引擎或生成源码不匹配，未写入版本。'));
  }
  return result;
}
