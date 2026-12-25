import { ui } from '../lib/siteText.js';
import ControlField from '../components/ControlField.jsx';
import MenuSelect from '../components/MenuSelect.jsx';
import { Suspense, useEffect, useId, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ArrowUpRight, Box, ChartNoAxesCombined, Download, FlaskConical, Layers3, LoaderCircle, PenTool, Upload } from 'lucide-react';
import { canvasBackup, latestCanvasDraft } from '../lib/standaloneSvgDraft.js';
import { lazyWithRetry } from '../lib/chunkRecovery.js';
import { appPath } from '../appPaths.js';
import { API_BASE_DEFAULT } from '../config.js';
import { exampleTable, MAX_FILE_BYTES, parseTable, readScientificFile } from './data.js';
import { downloadResult, isolatedHtml, renderEcosystem, RESULT_MIME, resultBytes } from './client.js';

import { ECOSYSTEM_TOOLS } from './catalog.js';
// The vector editor only loads when a result is opened in it.
const WorkspaceSvgEditor = lazyWithRetry(() => import('../workspace/WorkspaceSvgEditor.jsx'));
const ICONS = { semiotic: ChartNoAxesCombined, viznoir: Box, dataviz: Layers3 };
const TOOLS = ECOSYSTEM_TOOLS.map(tool => ({ ...tool, icon: ICONS[tool.id] }));

const PREVIEWS = {
  semiotic: new URL('./previews/semiotic.svg', import.meta.url).href,
  viznoir: new URL('./previews/viznoir.png', import.meta.url).href,
  dataviz: new URL('./previews/dataviz.png', import.meta.url).href,
};

export default function ResearchEcosystem({ account = {}, base = API_BASE_DEFAULT, request = renderEcosystem, initialTool = null, onSaveSvg }) {
  const [selected, setSelected] = useState(() => TOOLS.some(tool => tool.id === initialTool) ? initialTool : null);
  const canLeave=useRef(null);
  const switchTool=id=>{if(id!==selected&&canLeave.current?.()!==false)setSelected(id);};
  const tool = TOOLS.find(item => item.id === selected);
  return <section className="te-root" aria-label={ui("他山科研生态")}>
    {!tool ? <>
      <div className="te-intro"><h2>{ui('让科研数据，成为看得见的结果')}</h2><p>{ui('精选他山收录的科研工具，在图研中完成可视化与探索。')}</p></div>
      <div className="te-catalog">{TOOLS.map(({ icon: Icon, ...item }) => <article className={`te-tool te-tool-${item.id}`} key={item.id}>
        <div className="te-tool-preview" aria-hidden="true">
          <div className="te-preview-sheet"><img src={PREVIEWS[item.id]} alt="" width="720" height="440" decoding="async" /></div>
          <span className="te-preview-caption">{ui('示例预览')}</span>
        </div>
        <div className="te-tool-copy"><span className="te-engine"><Icon size={16} strokeWidth={1.6} aria-hidden="true" />{item.engine}</span><h3>{item.name}</h3><p>{item.description}</p><div className="te-formats"><span>{item.input}</span><ArrowRight size={13} aria-hidden="true" /><span>{item.output}</span></div></div>
        <button type="button" className="te-open" onClick={() => switchTool(item.id)} aria-label={`${ui('打开')}${item.name}`}>{ui('打开工具')}<ArrowUpRight size={18} aria-hidden="true" /></button>
      </article>)}</div>
      <p className="te-attribution">{ui('工具由原作者开源提供，他山收录，图研适配。各工具保留原项目来源与许可。')}</p>
    </> : <>
      <div className="te-workbench-header"><button type="button" className="te-back" onClick={() => switchTool(null)}><ArrowLeft size={16} />{ui('全部工具')}</button><nav aria-label={ui("切换科研工具")}>{TOOLS.map(item => <button type="button" key={item.id} aria-current={selected === item.id ? 'page' : undefined} onClick={() => switchTool(item.id)}>{item.engine}</button>)}</nav></div>
      <div className="te-tool-heading"><div><h2>{tool.name}</h2><p>{tool.description}</p></div><a href={tool.source} target="_blank" rel="noreferrer">{ui('项目来源')}<ArrowUpRight size={14} /></a></div>
      <ToolWorkbench key={`${account.user?.id || 'guest'}:${tool.id}`} tool={tool} account={account} base={base} request={request} onSaveSvg={onSaveSvg} canLeave={canLeave} />
      <p className="te-attribution"><a href={tool.catalog} target="_blank" rel="noreferrer">{ui('他山收录')}</a><span>·</span><a href={tool.source} target="_blank" rel="noreferrer">{tool.engine} / {tool.license}</a></p>
    </>}
  </section>;
}

function ToolWorkbench({ tool, account, base, request, onSaveSvg, canLeave }) {
  const [text, setText] = useState(''), [chart, setChart] = useState('scatter'), [fields, setFields] = useState({});
  const [title, setTitle] = useState(''), [file, setFile] = useState(null), [sample, setSample] = useState(false);
  const [field, setField] = useState(''), [camera, setCamera] = useState('isometric'), [colormap, setColormap] = useState('Viridis');
  const [availableFields, setAvailableFields] = useState([]);
  const [busy, setBusy] = useState(false), [reading, setReading] = useState(false), [error, setError] = useState(''), [result, setResult] = useState(null);
  const [synthetic, setSynthetic] = useState(false), [zoom, setZoom] = useState(100), [vector, setVector] = useState(null);
  const baseline=useRef(null),drafts=useRef(new WeakMap()),backup=useRef(null),dirty=useRef(false),saving=useRef(false);
  const [recovery,setRecovery]=useState(null),[warning,setWarning]=useState('');
  const scope={base,userId:account.user?.id,taskId:'ecosystem-'+tool.id,candidateId:tool.id};
  useEffect(()=>{
    let active=true;
    if(!spatial)latestCanvasDraft(scope).then(d=>{if(active&&d?.svg)setRecovery(d);}).catch(()=>{});
    canLeave.current=()=>!saving.current&&(!dirty.current||window.confirm(ui('矢量修改尚未保存到工作区，离开可能丢失修改。可先导出当前稿。确定离开？')));
    const warn=e=>{if(dirty.current){e.preventDefault();e.returnValue='';}};
    window.addEventListener('beforeunload',warn);
    return ()=>{active=false;canLeave.current=null;window.removeEventListener('beforeunload',warn);};
  },[base,account.user?.id,tool.id]);
  const pending = useRef(null), revision = useRef(0), alive = useRef(true), fileInput = useRef(null);
  const inputId = useId(), spatial = tool.id === 'viznoir';
  useEffect(() => { alive.current = true; return () => { alive.current = false; revision.current++; pending.current?.abort(); }; }, []);
  const table = useMemo(() => { try { return text ? parseTable(text) : null; } catch (e) { return { error: e.message }; } }, [text]);
  const columns = table?.columns || [], numeric = table?.numeric || [];
  const x = fields.x ?? (chart === 'bar' || chart === 'sankey' ? columns[0] : numeric[0]) ?? '';
  const y = fields.y ?? (chart === 'sankey' ? numeric[0] : numeric.find(key => key !== x) || numeric[0]) ?? '';
  const group = fields.group ?? (chart === 'sankey' ? columns.find(key => key !== x && key !== y) || '' : '');
  function edit(fn) { revision.current++; pending.current?.abort(); pending.current = null; setBusy(false); setResult(null); setError(''); fn(); }
  async function upload(event) {
    const picked = event.target.files?.[0]; event.target.value = ''; if (!picked) return;
    edit(() => {}); const current = revision.current; setReading(true);
    try {
      if (!picked.size || picked.size > MAX_FILE_BYTES) throw Error(ui('请选择非空且不超过 5 MiB 的文件。'));
      const value = spatial ? await readScientificFile(picked) : await picked.text();
      if (!spatial) parseTable(value);
      if (!alive.current || current !== revision.current) return;
      if (spatial) { setFile(value); setSample(false); setField(''); setAvailableFields([]); } else { setText(value); setFields({}); }
      setSynthetic(false);
    } catch (e) { if (alive.current && current === revision.current) setError(e.message); }
    finally { if (alive.current) setReading(false); }
  }
  function useExample() { edit(() => { setSynthetic(true); if (spatial) { setFile(null); setSample(true); setField(''); setAvailableFields([]); } else { setText(exampleTable(chart)); setFields({}); } }); }
  async function run(event) {
    event.preventDefault(); if (busy || reading) return;
    if (!account.user?.id) { account.onSignIn?.(); return; }
    setError(''); setResult(null);
    try {
      if (spatial && !file && !sample) throw Error(ui('请上传三维文件，或载入示例数据。'));
      const data = spatial ? null : parseTable(text);
      if (data && (!x || !y || chart === 'sankey' && !group)) throw Error(ui('请选择所需的数据字段。'));
      const payload = spatial ? { tool: tool.id, ...(file ? { file } : {}), options: { sample, ...(field.trim() ? { field: field.trim() } : {}), camera, colormap } }
        : { tool: tool.id, data: data.rows, options: { chart, x, y, ...(group ? { group } : {}), ...(title.trim() ? { title: title.trim() } : {}) } };
      const current = ++revision.current, controller = new AbortController(); pending.current = controller; setBusy(true);
      try {
        const value = await request({ base, userId: account.user.id, payload, signal: controller.signal });
        if (alive.current && revision.current === current) { setResult(value); setZoom(100); if (spatial) setAvailableFields([...new Set((value.summary?.availableFields || []).map(item => item.name))]); }
      } catch (e) { if (alive.current && revision.current === current && e.name !== 'AbortError') setError(e.message || ui('本次处理未完成，请重试。')); }
      finally { if (alive.current && revision.current === current) { setBusy(false); pending.current = null; } }
    } catch (e) { setError(e.message); }
  }
  function openVector(previous){
    try{
      const restored=previous?.svg?previous:null;
      const source=restored||result,existing=drafts.current.get(source);
      baseline.current=null;
      backup.current=existing?.backup||canvasBackup(scope,setWarning,restored);
      dirty.current=!!(restored||existing?.dirty);
      setVector({result:source,svg:existing?.svg||restored?.svg||new TextDecoder().decode(resultBytes(result)),taskId:crypto.randomUUID(),title:restored?.title||title.trim()||tool.engine+ui(' 矢量图')});
    }catch{setError(ui('结果无法在矢量画布中打开，请下载 SVG 后使用其他编辑器。'));}
  }
  function record(svg){
    baseline.current??=svg;
    if(!dirty.current&&svg===baseline.current)return;
    dirty.current=true;
    drafts.current.set(vector.result,{svg,backup:backup.current,dirty:true});
    backup.current.write({svg,title:vector.title,origin:'生态画布'});
  }
  function closeVector(){
    if(!canLeave.current())return;
    setVector(null);
    if(dirty.current)latestCanvasDraft(scope).then(d=>{if(d?.svg)setRecovery(d);}).catch(()=>{});
  }
  async function save(svg,identity){
    saving.current=true;
    try{
      await onSaveSvg(svg,{...identity,taskId:vector.taskId,newTaskTitle:vector.title,parentId:null,origin:'生态画布'});
      await backup.current.retire(svg);
      dirty.current=false;drafts.current.set(vector.result,{svg,dirty:false});setRecovery(null);
      baseline.current=svg;
      setVector(current=>current&&{...current,taskId:crypto.randomUUID()});
    }finally{saving.current=false;}
  }
  const select = (label, name, choices, value, optional = false) => <ControlField className="te-field" label={label}><MenuSelect value={value} onChange={event => edit(() => setFields(current => ({ ...current, [name]: event.target.value })))}><option value="">{optional ? ui('不分组') : ui('选择字段')}</option>{choices.map(key => <option value={key} key={key}>{key}</option>)}</MenuSelect></ControlField>;
  return <>
    {warning&&<p role="alert" className="te-hint">{warning}</p>}
    {!vector&&recovery&&<button type="button" className="te-back" onClick={()=>openVector(recovery)}>{ui('恢复本机矢量稿')}</button>}
    {vector && <Suspense fallback={<p className="te-hint" role="status">{ui('正在打开矢量画布…')}</p>}><div className="te-vector-editor"><WorkspaceSvgEditor standalone initialSvg={vector.svg} title={`${ui('矢量画布 ·')} ${tool.engine}`} closeLabel={ui("返回结果")} onClose={closeVector} onSave={onSaveSvg?save:undefined} onDraftChange={record} dataProtected figureTools={account.user?.id ? { base, userId: account.user.id } : undefined} /></div></Suspense>}
    <div className="te-workbench" hidden={!!vector}>
    <form className="te-input" onSubmit={run}>
      <div className="te-input-title"><h3>{spatial ? ui('科学数据') : ui('数据与图表')}</h3><button type="button" onClick={useExample} disabled={reading}>{ui('载入示例')}</button></div>
      <input ref={fileInput} id={inputId} className="te-file-native" type="file" accept={spatial ? '.vtk,.vtu,.vtp,.stl' : '.csv,.tsv,.json'} onChange={upload} tabIndex={-1} />
      <button type="button" className="te-upload" onClick={() => fileInput.current?.click()} disabled={reading}><Upload size={18} /><span>{reading ? ui('正在读取文件…') : file?.name || `${ui('上传')} ${spatial ? 'VTK / VTU / VTP / STL' : 'CSV / JSON'}`}</span></button>
      {spatial ? <p className="te-hint">{ui('最大 5 MiB；VTK / VTU / VTP 支持无压缩 ASCII，STL 支持文本或二进制。没有数值字段时按高度着色。')}</p> : <ControlField className="te-field te-data-label" label={<>{ui('或粘贴表格数据')}</>}><textarea aria-label={ui("表格数据")} value={text} placeholder={'time,response,group\n0,2.1,A\n1,3.4,A'} onChange={event => edit(() => { setText(event.target.value); setFields({}); setSynthetic(false); })} spellCheck={false} /><span className="te-hint">{ui('首行为列名，最多 5,000 行、40 列、5 MiB。')}</span></ControlField>}
      {synthetic && <p className="te-sample-note"><FlaskConical size={14} />{ui('当前为合成示例数据，仅用于体验工具。')}</p>}
      {table?.error && <p className="te-validation" role="status">{table.error}</p>}
      {table?.rows && <details className="te-table-details"><summary>{table.rows.length} {ui('行 ·')} {columns.length} {ui('列 · 查看数据')}</summary><div className="te-table-scroll"><table><thead><tr>{columns.slice(0, 8).map(key => <th key={key}>{key}</th>)}</tr></thead><tbody>{table.rows.slice(0, 5).map((row, i) => <tr key={i}>{columns.slice(0, 8).map(key => <td key={key}>{String(row[key] ?? '—')}</td>)}</tr>)}</tbody></table></div><p className="te-hint">{ui('预览前 5 行、8 列，计算使用全部已载入数据。')}</p></details>}
      <div className="te-options">
        {spatial ? <>
          <ControlField className="te-field" label={<>{ui('着色字段')}</>}>{availableFields.length ? <MenuSelect value={field} onChange={event => edit(() => setField(event.target.value))}><option value="">{ui('自动选择')}</option>{availableFields.map(name=><option key={name} value={name}>{name}</option>)}</MenuSelect> : <input value={field} maxLength={128} placeholder={ui("自动选择（可填写字段名称）")} onChange={event => edit(() => setField(event.target.value))} />}<span className="te-hint">{ui('首次渲染后，可从数据中识别到的字段中选择。')}</span></ControlField>
          <ControlField className="te-field" label={<>{ui('视角')}</>}><MenuSelect value={camera} onChange={event => edit(() => setCamera(event.target.value))}><option value="isometric">{ui('等轴测')}</option><option value="front">{ui('正面')}</option><option value="top">{ui('俯视')}</option><option value="right">{ui('右侧')}</option></MenuSelect></ControlField>
          <ControlField className="te-field" label={<>{ui('色标')}</>}><MenuSelect value={colormap} onChange={event => edit(() => setColormap(event.target.value))}><option value="Viridis">Viridis</option><option value="Cool to Warm">{ui('冷暖对比')}</option><option value="Plasma">Plasma</option></MenuSelect></ControlField>
        </> : <>
          <ControlField className="te-field" label={<>{ui('图表类型')}</>}><MenuSelect value={chart} onChange={event => edit(() => { setChart(event.target.value); setFields({}); })}><option value="scatter">{ui('散点图')}</option><option value="line">{ui('折线图')}</option>{tool.id === 'semiotic' ? <><option value="bar">{ui('柱状图')}</option><option value="sankey">{ui('桑基图')}</option></> : <option value="histogram">{ui('直方图')}</option>}</MenuSelect></ControlField>
          <div className="te-field-pair">{select(chart === 'sankey' ? ui('来源字段') : ui('横轴字段'), 'x', chart === 'bar' || chart === 'sankey' ? columns : numeric, x)}{select(chart === 'sankey' ? ui('流量字段') : ui('纵轴字段'), 'y', numeric, y)}</div>
          {select(chart === 'sankey' ? ui('目标字段') : ui('分组字段（可选）'), 'group', columns, group, chart !== 'sankey')}
          <ControlField className="te-field" label={<>{ui('图表标题（可选）')}</>}><input value={title} maxLength={120} placeholder={ui("为这次结果命名")} onChange={event => edit(() => setTitle(event.target.value))} /></ControlField>
        </>}
      </div>
      {error && <p className="te-error" role="alert">{error}</p>}
      <button className="te-submit" type="submit" disabled={busy || reading || !!table?.error}>{busy ? <><LoaderCircle size={17} className="tw-spin" />{ui('正在处理…')}</> : !account.user?.id ? ui('登录后使用') : spatial ? ui('开始渲染') : ui('生成可视化')}</button>
      <p className="te-hint te-retention">{ui('结果保留在当前页面，请及时下载。切换工具或离开页面后清空。')}</p>
    </form>
    <div className="te-output" aria-busy={busy}>
      <div className="te-output-heading"><h3>{result ? ui('可视化结果') : ui('结果预览')}</h3>{result && <div className="te-output-actions">{result.format === 'svg' && <button type="button" onClick={openVector}><PenTool size={16} />{ui('在矢量画布中编辑')}</button>}<button type="button" onClick={() => downloadResult(result)}><Download size={16} />{ui('下载')} {result.format.toUpperCase()}</button></div>}</div>
      {result ? <ResultView result={result} zoom={zoom} onZoom={setZoom} /> : <div className="te-empty-result">{busy ? <LoaderCircle size={32} className="tw-spin" /> : <tool.icon size={40} strokeWidth={1.3} />}<p>{busy ? ui('正在处理你的数据') : ui('从一份数据开始')}</p><span>{busy ? ui('结果完成后会显示在这里。') : ui('上传文件或载入示例，选择参数后即可生成。')}</span></div>}
      {result && <p className="te-result-meta">{ui('由')} {tool.engine}{result.engineVersion ? ` ${result.engineVersion}` : ''} {ui('渲染')}{synthetic ? ui(' · 合成示例') : ''}{spatial ? ` ${ui('· 字段')} ${result.summary?.field || ui('自动')} ${ui('· 视图用于呈现已有数据')}` : ''}</p>}
      {result?.summary?.generatedElevation && <p className="te-result-meta">{ui('Elevation 由几何位置生成，用于显示高度，不代表实测物理量。')}</p>}
    </div>
  </div>
  </>;
}

function ResultView({ result, zoom, onZoom }) {
  const html = useMemo(() => result.format === 'html' ? isolatedHtml(result) : null, [result]);
  const frameRef = useRef(null);
  const sendHtml = () => {
    const target = frameRef.current?.contentWindow;
    if (target && html) target.postMessage({ type: 'tuyan-ecosystem-render', html }, '*');
  };
  useEffect(() => {
    if (!html) return undefined;
    const onMessage = event => {
      if (event.source !== frameRef.current?.contentWindow) return;
      if (event.data?.type === 'tuyan-ecosystem-ready') sendHtml();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [html]);
  // Load via an isolated HTTP document rather than srcDoc so the parent app keeps
  // strict `script-src 'self'` while the opaque-origin sandbox executes DataViz.
  if (html) return <iframe key={html} ref={frameRef} className="te-html-result" title={ui("DataViz 交互数据探索结果")} src={appPath('/ecosystem-preview.html')} sandbox="allow-scripts" referrerPolicy="no-referrer" onLoad={sendHtml} />;
  return <><div className="te-image-result"><img src={`data:${RESULT_MIME[result.format]};base64,${result.base64}`} alt={`${result.tool} ${ui('可视化结果')}`} style={{ width: `${zoom}%`, maxWidth: 'none' }} /></div><label className="te-zoom">{ui('预览缩放')}<input type="range" min="50" max="200" step="10" value={zoom} onChange={event => onZoom(Number(event.target.value))} />{zoom}%</label></>;
}
