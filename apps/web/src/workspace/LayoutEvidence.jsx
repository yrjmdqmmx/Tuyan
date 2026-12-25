import { ui } from '../lib/siteText.js';
import InfoTip from '../components/InfoTip.jsx';

const directions = { RIGHT: ui('向右'), LEFT: ui('向左'), UP: ui('向上'), DOWN: ui('向下') };
const layerings = { NETWORK_SIMPLEX: ui('网络单纯形'), LONGEST_PATH: ui('最长路径') };
export function strategyLabel(strategy) {
  if (typeof strategy === 'string') return strategy;
  if (!strategy) return '';
  return [directions[strategy.direction], layerings[strategy.layering],
    Number.isFinite(strategy.layerSpacing) && ui('层距 ') + strategy.layerSpacing,
    Number.isFinite(strategy.nodeSpacing) && ui('节点间距 ') + strategy.nodeSpacing].filter(Boolean).join(' · ');
}

export function jobLayout(job) {
  if (job?.layoutEvidence) return job.layoutEvidence;
  for (const stage of [...(job?.stages || [])].reverse()) {
    if (stage.layoutEvidence) return stage.layoutEvidence;
    if (typeof stage.text === 'string' && stage.text.includes('layoutEvidence')) {
      try {
        const evidence = JSON.parse(stage.text)?.layoutEvidence;
        if (evidence) return evidence;
      } catch { /* Some stage notes are prose. */ }
    }
  }
}

export default function LayoutEvidence({ evidence }) {
  if (!evidence) return null;
  const { candidateCount, winningStrategy, target, passed } = evidence;
  const strategy = strategyLabel(winningStrategy);
  return <div className="tw-layout-evidence">
    <strong>{ui('布局评估')}</strong>
    {Number.isInteger(candidateCount) && <span> · {candidateCount} {ui('个候选')}</span>}
    {strategy && <span> {ui('· 胜出策略')} {strategy}</span>}
    {target && <InfoTip label={ui("布局物理目标")} title={ui("出版目标")}>
      {[target.widthMm && ui('栏宽 ') + target.widthMm + ' mm', target.minFontPt && ui('最小字号 ') + target.minFontPt + ' pt',
        target.minStrokePt && ui('最小线宽 ') + target.minStrokePt + ' pt'].filter(Boolean).join(' · ')}
    </InfoTip>}
    {passed === true && <span> {ui('· 已达标')}</span>}
    {passed === false && <p className="tw-preflight-hint" role="alert">{ui('未通过物理目标，请人工复核字号、线宽和重叠。')}</p>}
  </div>;
}
