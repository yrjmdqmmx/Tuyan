import { globalSite } from '../lib/siteEdition.js';
import { poolEntries } from './plusCatalog.js';

export default function HostedModels({catalog}) {
  if (!catalog?.modelPool) return null;
  const models = ['text', 'image'].flatMap(role => poolEntries(catalog, role)
    .filter(model => model.enabled !== false && model.available !== false)
    .map(model => ({...model, role})));
  if (!models.length) return null;
  const groups = globalSite
    ? [['plus', 'Plus'], ['pro', 'Pro adds'], ['max', 'Max & Ultra add']]
    : [['text', '文本'], ['image', '绘图']];
  return <details className="tw-hosted-models">
    <summary>{globalSite ? `Hosted models (${models.length})` : `会员托管模型（${models.length} 款）`}</summary>
    <dl>{groups.map(([group, title]) => {
      const entries = models.filter(model => (globalSite ? model.minTier : model.role) === group);
      return entries.length > 0 && <div key={group}>
        <dt>{title}</dt>
        <dd>{entries.map(model => <span key={model.key}>{model.label}</span>)}</dd>
      </div>;
    })}</dl>
  </details>;
}
