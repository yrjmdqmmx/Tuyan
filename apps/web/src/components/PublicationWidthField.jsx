import { ui } from '../lib/siteText.js';
import { useEffect, useState } from 'react';
import { importWithRetry } from '../lib/chunkRecovery.js';
import { validWidth, widthLabel, widthOptions, WIDTH_ERROR } from '../lib/publicationWidths.js';
import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';

// Generic projects and canvases do not need the archive. A missing version
// stays unavailable and is never substituted with the latest edition.
export function usePublicationSpecs(selection, format, checkMode = 'stage') {
  const key = selection ? JSON.stringify({ ...selection, widthMm: undefined }) : '';
  const [result, setResult] = useState(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    importWithRetry(() => import('@paperbanana/api/journal-rules')).then(({ journalSnapshot, resolveJournalSpecs }) => {
      // Width is the user's input. Presets depend on scope, never the typed number.
      const snapshot = journalSnapshot({ ...JSON.parse(key), widthMm: 85 });
      const specs = resolveJournalSpecs(snapshot, format, { checkMode });
      if (live) setResult({ key, format, checkMode, specs });
    }).catch(error => {
      if (live) setResult({ key, format, checkMode, error: error.name === 'JournalRuleError' ? error.message : ui('期刊规格载入失败。') });
    });
    return () => { live = false; };
  }, [key, format, checkMode]);
  if (!key) return {};
  return result?.key === key && result.format === format && result.checkMode === checkMode ? result : { loading: true };
}

export default function PublicationWidthField({ value, onChange, specs, optional = false, disabled = false, validOnly = false }) {
  const options = widthOptions(specs);
  const [custom, setCustom] = useState(false), [pending, setPending] = useState(null);
  const actual = pending ?? value ?? '';
  const chosen = options.find(p => p.widthMm === Number(actual));
  const choice = custom || (!chosen && !(optional && value == null)) ? 'custom' : String(value ?? '');
  const invalid = choice === 'custom' && !validWidth(actual);
  function choose(next) {
    setCustom(next === 'custom'); setPending(null);
    if (next !== 'custom') onChange(next === '' ? null : Number(next));
    else if (value == null) onChange(120);
  }
  function edit(text) {
    if (validOnly && !validWidth(text)) { setPending(text); return; }
    setPending(null); onChange(validOnly ? Number(text) : text);
  }
  return <>
    <ControlField className="tw-setting-row" label={<>{ui('版面宽度')}</>}>
      <MenuSelect value={choice} disabled={disabled} onChange={e => choose(e.target.value)}>
        {optional && <option value="">{ui('不指定')}</option>}
        {options.map(p => <option key={p.widthMm} value={String(p.widthMm)}>{widthLabel(p)}</option>)}
        <option value="custom">{ui('自定义')}</option>
      </MenuSelect>
    </ControlField>
    {choice === 'custom' && <ControlField className="tw-setting-row" label={<>{ui('自定义版面宽度（mm）')}</>}>
      <input type="number" min="10" max="1000" step="any" value={actual} disabled={disabled} aria-invalid={invalid || undefined}
        onChange={e => edit(e.target.value)} onBlur={() => { if (validOnly) setPending(null); }}/>
    </ControlField>}
    {invalid && <p className="tw-figure-error" role="alert">{WIDTH_ERROR}</p>}
  </>;
}
