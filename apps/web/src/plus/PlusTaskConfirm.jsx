import { ui } from '../lib/siteText.js';
import {useState,useRef} from 'react';
import WorkspaceVectorSettings from '../workspace/WorkspaceVectorSettings.jsx';
import {vectorEngineLabel} from '../workspace/workspaceVector.js';
import {STYLE_LABELS,vectorStyle} from '../workspace/vectorStyle.js';
import {getPublicationPalette} from '../../../../packages/figure-taxonomy/src/publication-style.js';
import '../workspace/drawingSettings.css';
import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import {formatCredits,managedSpecSummary} from './plusCatalog.js';
import './plus-workspace.css';

// Loaded on demand by the workspace host, only once a managed task asks for confirmation.
export default function PlusTaskConfirm({value,onConfirm,onCancel}){
  if(!value)return null;
  return <Quote key={value.quote.token} value={value} onConfirm={onConfirm} onCancel={onCancel}/>;
}
function Quote({value,onConfirm,onCancel}){
  const {vector,catalog=null}=value;
  const [current,setCurrent]=useState(value), [settings,setSettings]=useState(vector?.settings);
  const [error,setError]=useState(''),[pending,setPending]=useState(false),request=useRef(0);
  const {quote,spec}=current,summary=managedSpecSummary(catalog,spec);
  const style=vector&&vectorStyle(settings);
  async function update(next) {
    const id=++request.current;
    setSettings(next);setPending(true);setError('');
    try {
      const result=await vector.requote(next);
      if(id===request.current&&result)setCurrent(result);
    } catch(e) {if(id===request.current)setError(e.message||ui('重新报价失败，请重试。'));}
    finally {if(id===request.current)setPending(false);}
  }
  const shape=spec.kind==='edit'?[ui('修改原图')]:[spec.candidates===1?ui('1 个候选'):`${spec.candidates} ${ui('个候选')}`,spec.reviews===1?ui('1 轮评审'):`${spec.reviews} ${ui('轮评审')}`];
  return <WorkspaceDialog title={quote.simulation?ui('确认模拟任务'):ui('确认积分使用')} onClose={onCancel}>
    <div className="tw-plus-confirm">
      {value.title && <strong style={{overflowWrap:'anywhere'}}>{value.title}</strong>}
      <ul className="tw-plus-confirm-spec" aria-label={ui("任务规格")}>
        <li data-kind="tier">{summary.plan}</li><li>{spec.path.toUpperCase()}</li><li>{summary.mode}</li>
        {shape.map(item=><li key={item}>{item}</li>)}
        {spec.path==='png'&&spec.imageSize&&<li>{spec.imageSize}</li>}
      </ul>
      {vector&&<details className="tw-figure-style">
        <summary>{vectorEngineLabel(settings.vectorEngine||'auto')} · {STYLE_LABELS[style.stylePreset]} · {getPublicationPalette(style.palette).name} · {style.widthMm} mm</summary>
        <WorkspaceVectorSettings managed settings={settings} text={vector.text} attachments={vector.attachments} onChange={update}/>
      </details>}
      <dl className="tw-plus-confirm-models" aria-label={ui("使用模型")}>
        <div><dt>{ui('文本')}</dt><dd>{summary.text}</dd></div>
        {summary.image&&<div><dt>{ui('绘图')}</dt><dd>{summary.image}</dd></div>}
      </dl>
      {error?<div role="alert">{error} <button type="button" onClick={()=>update(settings)}>{ui('重新报价')}</button></div>
        :<strong role="status" className="tw-plus-confirm-credits">{pending?ui('正在重新报价…'):`${ui('最多预留')} ${formatCredits(quote.credits)} ${ui('积分')}`}</strong>}
      <p>{quote.simulation?ui('本地模拟，不调用模型。此数值不作为正式扣分标准。'):summary.overseas?ui('按渠道费用回执结算，未使用部分释放；回执缺失或费用待核对时保留预留。'):ui('按确认的实际模型用量结算，未使用部分释放；费用待核对时保留预留。')}</p>
      <div className="tw-plus-confirm-actions"><button type="button" className="tw-secondary" onClick={onCancel}>{ui('取消')}</button><button type="button" className="tw-primary" disabled={pending||!!error} onClick={onConfirm}>{quote.simulation?ui('确认模拟执行'):ui('确认并开始')}</button></div>
    </div>
  </WorkspaceDialog>;
}
