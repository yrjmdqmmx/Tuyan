import WorkspaceDialog from '../workspace/WorkspaceDialog.jsx';
import {formatCredits,managedSpecSummary} from './plusCatalog.js';
import './plus-workspace.css';

// Loaded on demand by the workspace host, only once a managed task asks for confirmation.
export default function PlusTaskConfirm({value,onConfirm,onCancel}){
  if(!value)return null;
  const {quote,spec,catalog=null}=value,summary=managedSpecSummary(catalog,spec);
  const shape=spec.kind==='edit'?['修改原图']:[`${spec.candidates} 个候选`,`${spec.reviews} 轮评审`];
  return <WorkspaceDialog title={quote.simulation?'确认模拟任务':'确认积分使用'} onClose={onCancel}>
    <div className="tw-plus-confirm">
      <ul className="tw-plus-confirm-spec" aria-label="任务规格">
        <li data-kind="tier">{summary.plan}</li><li>{spec.path.toUpperCase()}</li><li>{summary.mode}</li>
        {shape.map(item=><li key={item}>{item}</li>)}
        {spec.path==='png'&&spec.imageSize&&<li>{spec.imageSize}</li>}
      </ul>
      <dl className="tw-plus-confirm-models" aria-label="使用模型">
        <div><dt>文本</dt><dd>{summary.text}</dd></div>
        {summary.image&&<div><dt>绘图</dt><dd>{summary.image}</dd></div>}
      </dl>
      <strong className="tw-plus-confirm-credits">最多预留 {formatCredits(quote.credits)} 积分</strong>
      <p>{quote.simulation?'本地模拟，不调用模型。此数值不作为正式扣分标准。':summary.overseas?'按渠道费用回执结算，未使用部分释放；回执缺失或费用待核对时保留预留。':'按确认的实际模型用量结算，未使用部分释放；费用待核对时保留预留。'}</p>
      <div className="tw-plus-confirm-actions"><button type="button" className="tw-secondary" onClick={onCancel}>取消</button><button type="button" className="tw-primary" onClick={onConfirm}>{quote.simulation?'确认模拟执行':'确认并开始'}</button></div>
    </div>
  </WorkspaceDialog>;
}
