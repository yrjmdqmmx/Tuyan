import {Unlink2} from 'lucide-react';
import {FIGURE_ARROW_KINDS,detachConnector,legacyArrowDirection,setArrowKind,setConnectorPaint,switchRoute} from '../lib/svgConnectors.js';
import {findSvgNode} from '../lib/svgDocument.js';
import {objectId} from '../lib/svgIndex.js';
import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';

const arrows={
  arrow:['激活箭头','M3 10H29 M22 4L29 10L22 16'],
  bidirectional:['双向箭头','M3 10H29 M22 4L29 10L22 16 M10 4L3 10L10 16'],
  inhibition:['抑制箭头','M3 10H27 M27 3V17'],
  reversible:['可逆反应箭头','M3 7H29L23 2 M29 13H3L9 18'],
};
export default function SvgConnectorTools({node,route,mutate,dashed,blocked}){
  const kind=node.getAttribute('data-tuyan-arrow-kind');
  const attached=node.hasAttribute('data-tuyan-from')||node.hasAttribute('data-tuyan-to');
  const run=(fn,arg,geometry=true)=>mutate(root=>fn(root,findSvgNode(root,objectId(node)),arg),geometry);
  return <>
    {node.localName!=='polygon'&&<>
      <div className="svg-segments" role="group" aria-label="科研箭头">
        {FIGURE_ARROW_KINDS.map(id=><button type="button" key={id} aria-label={arrows[id][0]} title={arrows[id][0]} disabled={blocked}
          aria-pressed={kind===id} onClick={()=>run(setArrowKind,id)}>
          <svg aria-hidden="true" viewBox="0 0 32 20" width="32" height="20" stroke="currentColor" fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={arrows[id][1]}/></svg>
        </button>)}
      </div>
      <div className="svg-segments" role="group" aria-label="连线路径">
        <button type="button" disabled={blocked} aria-pressed={!route.model&&route.points.length===2&&!route.orthogonal} onClick={()=>run(switchRoute,'straight')}>直线</button>
        <button type="button" disabled={blocked} aria-pressed={route.orthogonal} onClick={()=>run(switchRoute,'orthogonal')}>正交</button>
        {attached&&<button type="button" disabled={blocked} onClick={()=>run(detachConnector)}><Unlink2 size={14} aria-hidden="true"/>解除绑定</button>}
      </div>
    </>}
    <ControlField label={<>箭头方向</>}><MenuSelect aria-label="箭头方向" value="" disabled={blocked} onChange={e=>run(legacyArrowDirection,e.target.value)}>
      <option value="" disabled>保留原样</option><option value="end">正向</option><option value="start">反向</option><option value="both">双向</option><option value="none">无箭头</option>
    </MenuSelect></ControlField>
    <ControlField label={<>线条样式</>}><MenuSelect aria-label="线条样式" value={dashed?'dash':'none'}
      onChange={e=>run((root,n)=>setConnectorPaint(root,n,'stroke-dasharray',e.target.value==='dash'?'8 5':'none'),null,false)}>
      <option value="none">实线</option><option value="dash">虚线</option>
    </MenuSelect></ControlField>
  </>;
}
