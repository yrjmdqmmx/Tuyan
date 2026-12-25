import { ui } from '../lib/siteText.js';
import {PLUS_MODEL_POOL} from '../../../../packages/api/src/plus.mjs';

// A saved pick the pool no longer offers keeps its contract name when it has one.
const staleLabel = value => PLUS_MODEL_POOL.text[value]?.label || PLUS_MODEL_POOL.image[value]?.label || value;

/**
 * <option> / <optgroup> children shared by native selects and MenuSelect:
 * "automatic" first, then the pool grouped by vendor. Called as a function so
 * MenuSelect can read the options directly.
 */
export function managedModelOptions({groups, value = '', autoLabel}) {
  const known = groups.some(group => group.models.some(model => model.key === value));
  return [
    <option key="auto" value="">{autoLabel}</option>,
    ...(value && !known ? [<option key="stale" value={value} disabled>{`${staleLabel(value)} ${ui('· 已下线')}`}</option>] : []),
    ...groups.map(group => <optgroup key={group.vendor} label={group.vendor}>
      {group.models.map(model => <option key={model.key} value={model.key} disabled={model.disabled}>{model.note ? `${model.label} · ${model.note}` : model.label}</option>)}
    </optgroup>),
  ];
}
