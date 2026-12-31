import { ui } from '../lib/siteText.js';
import { Elapsed } from './GenerationProgressPanel.jsx';
import { resolveImageUrl } from '../utils.js';
import FigureViewport from './FigureViewport.jsx';

// Use only observed stages. A missing or skipped phase is not a completion.
const phases = [
  [ui('参考检索'), 'reference', 'reference_observation', 'retrieval'],
  [ui('构图规划'), 'planner', 'stylist', 'input_understanding', 'input-understanding'],
  [ui('渲染生成'), 'render', 'rendering', 'svg_rendering', 'svg_source', 'composition'],
  [ui('盲审核验'), 'critic', 'observation', 'review_status', 'review_resolved'],
];
const phaseOf = stage => phases.findIndex(([, ...types]) => types.includes(stage?.type));
function currentProgress(progress, taskId, run) {
  return progress?.taskId === taskId && progress?.runId === run.id ? progress : null;
}
export function runningLabel(run, taskId, parent, progress) {
  const snapshot = currentProgress(progress, taskId, run);
  const latest = snapshot?.stages.at(-1);
  const stage = snapshot?.refreshFailed ? ui('更新延迟') : snapshot?.status === 'awaiting_provider' ? ui('等待渠道恢复')
    : !run.accepted ? ui('正在确认提交') : ['queued','pending'].includes(snapshot?.status) ? ui('任务排队中')
    : ['rendering','svg_rendering'].includes(latest?.type) ? ui('渲染中') : phases[phaseOf(latest)]?.[0] || ui('执行中');
  const target = parent ? parent.candidateLabel + ' v' + parent.number : run.path.toUpperCase();
  return target + ' · ' + stage;
}

function Pipeline({ snapshot }) {
  const stages = snapshot?.stages || [];
  const current = phaseOf(stages.at(-1));
  return <ol className="tw-pipeline">
    {phases.map(([title], index) => {
      const records = stages.filter(stage => phaseOf(stage) === index);
      const durations = records.map(stage => stage.durationMs).filter(ms => Number.isFinite(ms) && ms > 0);
      return <li key={title} aria-current={index === current ? 'step' : undefined}
        data-observed={!!records.length} data-failed={!!records.at(-1)?.failed}>
        <b>{index+1}</b><span>{title}</span>
        <small>{durations.length ? (durations.reduce((a,b)=>a+b,0)/1000).toFixed(1)+' s' : '—'}</small>
      </li>;
    })}
  </ol>;
}

export default function GenerationCanvas({ run, progress, taskId }) {
  const snapshot = currentProgress(progress, taskId, run);
  const last = snapshot?.stages.at(-1);
  const waiting = snapshot?.status === 'awaiting_provider';
  const queued = ['queued', 'pending'].includes(snapshot?.status);
  const headline = waiting ? ui('等待渠道恢复') : !run.accepted ? ui('正在确认提交') : queued ? ui('任务排队中') : last ? last.title : ui('等待执行服务返回进展');
  const image = snapshot?.preview && resolveImageUrl(snapshot.base || '', snapshot.preview.url);
  return <section className="tw-generation" aria-label={ui("实时生成画布")} aria-busy="true">
    {image ? <FigureViewport key={snapshot.preview.id} previewLabel={`${ui('过程图：')}${snapshot.preview.title}`} version={{ url: image, review: ui('过程图 · 尚未交付'), origin: snapshot.preview.title }} />
      : <div className="tw-generation-placeholder">
          <Elapsed snapshot={snapshot} run={run}/>
          <h2 key={headline}>{headline}</h2>
          <Pipeline snapshot={snapshot}/>
          {waiting && <p>{ui('恢复后将继续当前任务。')}</p>}
        </div>}
  </section>;
}
