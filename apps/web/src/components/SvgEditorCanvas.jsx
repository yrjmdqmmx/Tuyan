import { ui } from '../lib/siteText.js';
import { globalSite } from '../lib/siteEdition.js';
import InfoTip from './InfoTip.jsx';
import {useSvgTransaction} from '../lib/svgTransaction.js';
import ControlField from './ControlField.jsx';
import MenuSelect from './MenuSelect.jsx';
import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {captureEndpoint,captureTransforms,logicalTarget,documentMatrix} from '../lib/svgGraph.js';
import {cachedBounds,edgeId,svgIndex} from '../lib/svgIndex.js';
import {anchorTargets,bindEndpoint,nearestAnchor,nodeAnchors,nodeBox,setConnectorPaint} from '../lib/svgConnectors.js';
import {connectorEnds,readConnector} from '../lib/svgConnectorGeometry.js';
import {apply as applyMatrix} from '../lib/svgMatrix.js';
import {copyObjects,copiedObjects,pasteSelection} from '../lib/svgClipboard.js';
import {applyAppearance,presentationValue,sampleAppearance,similarObjects} from '../lib/svgAppearance.js';
import SvgConnectorTools from './SvgConnectorTools.jsx';
import {changeSvg,findSvgNode,groupSvg,parseSvg,selectionOwner,setSvgAttribute,topSelection,ungroupSvg} from '../lib/svgDocument.js';
import {inlineOwner,inlineTextValue,writeInlineText} from '../lib/svgInlineText.js';
import {printMeasurement,printScale} from '../lib/svgPrint.js';
import SvgInlineEditor from './SvgInlineEditor.jsx';
import {inspectSvgFonts,primaryFont,setTextSizes,SVG_CANVAS_STYLE} from '../lib/svgTypography.js';
import {addSvgObject,deleteSvgObjects,duplicateSvgObjects} from '../lib/svgObjects.js';
import {assertSvgEditable,assertSvgResourceEditable,reorderSvgLayers,setSvgHidden,setSvgLocked,sortSvgObject,svgEditBlockReason,svgLayerState} from '../lib/svgLayers.js';
import {rectangleBetween,selectedDragTarget,marqueeCandidates,selectMarquee,visibleSvgObject,snapReferences,snapTranslation,snapPoint,snapResize,readSvgGuides,writeSvgGuides,addSvgGuide} from '../lib/svgSelection.js';
import SvgObjectTree from './SvgObjectTree.jsx';
import {Bold,Italic,Paintbrush,MousePointer2,Hand,Type,Shapes,Layers,Copy,Trash2,Undo2,Redo2,ZoomIn,ZoomOut,Scan,Focus,RotateCw,Palette,Move,AlignHorizontalJustifyCenter,ArrowUpRight,BoxSelect,Magnet,Ruler,Spline,CircleHelp,ImagePlus,Sigma,FlaskConical,Code2,Frame,Sparkles} from 'lucide-react';
import SvgColorField,{SvgPaletteSwatches} from './SvgColorField.jsx';
import SvgFormulaDialog from './SvgFormulaDialog.jsx';
import SvgIconLibrary from './SvgIconLibrary.jsx';
import SvgSourceDrawer from './SvgSourceDrawer.jsx';
import SvgCanvasPanel from './SvgCanvasPanel.jsx';
import {applyPaletteToLayer,createSvgLayer,deleteSvgLayer,insertionLayer,isSemanticLayer,listSvgLayers,moveObjectsToLayer,moveSvgLayer,organizeSvgLayers,placeInLayer,recolorSvgLayer,renameSvgLayer,setSvgLayerOpacity,setSvgLayerRole,setSvgLayerTypography,svgLayerMemberIds,topLevelContent} from '../lib/svgSemanticLayers.js';
import {insertRasterLayer,readRasterFile} from '../lib/rasterLayer.js';
import {FORMULA_ATTR,FORMULA_SIZE,insertFormula,replaceFormula} from '../lib/latexToSvg.js';
import {ICON_ATTR,insertScientificIcon} from '../lib/scientificIcons.js';
import {PANEL_LABEL_ATTR,addPanelLabel,clearPhysicalSize,expandToRatio,fitIntoCell,fitToContent,nextPanelIndex,panelCells,panelLabelText,physicalSize,readViewBox,readingOrder,setCanvasViewBox,setPhysicalWidth} from '../lib/svgCanvasSize.js';
import {resizeHandles,resizeFromHandle,rotationDelta,zoomAroundPoint} from '../lib/svgViewport.js';
import {parseEditablePath,serializeEditablePath,movePathPoint,splitPathSegment,deletePathNode,pathHandles,updatePathArc,pathNodeDeleteReason} from '../lib/svgPath.js';
import {arcGeometry,arcEditFrame,arcParameterHandles,dragArcParameter} from '../lib/svgArc.js';
import SvgInspector from './SvgInspector.jsx';
import SvgToolMenu from './SvgToolMenu.jsx';
import SvgShapeIcon from './SvgShapeIcon.jsx';
import SvgPathNodes from './SvgPathNodes.jsx';
import ColorblindPreviewControl,{ColorblindPill} from './ColorblindPreviewControl.jsx';
import {normalizePublicationPaletteId} from '@paperbanana/api/publication-palettes';
const objectNames={text:ui('文字'),tspan:ui('文字片段'),g:ui('分组'),line:ui('连线'),path:'路径',rect:ui('矩形'),circle:ui('圆形'),ellipse:ui('椭圆'),image:ui('图片'),use:ui('引用')};
function ToolButton({icon:Icon,children,label,...props}){return <button type="button" aria-label={label} title={props.title||label} {...props}>{Icon&&<Icon size={16} aria-hidden="true"/>}{children&&<span>{children}</span>}</button>;}


const domMatrix = m => new DOMMatrix([m.a,m.b,m.c,m.d,m.e,m.f]);
// Absolute overlays start at the padding edge, while client coordinates include the border.
function overlayOrigin(view){const r=view.getBoundingClientRect();return {left:r.left+view.clientLeft,top:r.top+view.clientTop};}
function elementMatrix(node,root) { return domMatrix(root.getScreenCTM()).inverse().multiply(domMatrix(node.getScreenCTM())); }
function bounds(node,root) {
  const b=node.getBBox(),m=elementMatrix(node,root);
  const points=[[b.x,b.y],[b.x+b.width,b.y],[b.x,b.y+b.height],[b.x+b.width,b.y+b.height]].map(([x,y])=>new DOMPoint(x,y).matrixTransform(m));
  const x=Math.min(...points.map(p=>p.x)),y=Math.min(...points.map(p=>p.y));
  return {x,y,width:Math.max(...points.map(p=>p.x))-x,height:Math.max(...points.map(p=>p.y))-y};
}
function union(boxes) {
  const x=Math.min(...boxes.map(b=>b.x)),y=Math.min(...boxes.map(b=>b.y));
  return {x,y,width:Math.max(...boxes.map(b=>b.x+b.width))-x,height:Math.max(...boxes.map(b=>b.y+b.height))-y};
}
function freshId(root,prefix){const used=svgIndex(root).byId;let n=1;while(used.has(`${prefix}-${n}`))n++;return `${prefix}-${n}`;}
function contentBounds(root){
  const boxes=[];
  for(const node of topLevelContent(root)){if(svgLayerState(node).hidden||typeof node.getBBox!=='function')continue;try{const b=bounds(node,root);if(b.width>0||b.height>0)boxes.push(b);}catch{/* non-rendered node */}}
  return boxes.length?union(boxes):null;
}
const typefaces=['Noto Sans','Arial','Times New Roman','DejaVu Sans'];
function Field({label,value,onApply,type='text',printProperty,scale,...props}) {
  const [draft,setDraft]=useState(String(value??''));
  const cancelled=useRef(false);
  const printId=useId(),measurement=printMeasurement(draft,scale,printProperty);
  useEffect(()=>setDraft(String(value??'')),[value]);
  return <ControlField label={label}><input aria-label={label} aria-describedby={measurement?printId:undefined} type={type} value={draft} {...props} onChange={e=>{cancelled.current=false;setDraft(e.target.value);}} onBlur={()=>{if(!cancelled.current&&draft!==String(value??''))onApply(type==='number'?Number(draft):draft);cancelled.current=false;setDraft(String(value??''));}} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur();if(e.key==='Escape'){cancelled.current=true;setDraft(String(value??''));e.currentTarget.blur();}}}/>
    {measurement&&<span id={printId} aria-live="polite" className={`svg-print-pt${measurement.low?' is-low':''}`}>
      {measurement.pt.toFixed(2)} pt{measurement.low&&<span> {ui('· 低于')} {measurement.minimum} pt</span>}
    </span>}
  </ControlField>;
}

export default function SvgEditorCanvas({entityBindings,svg,readOnly,onChange:write,transaction:parentTransaction,onError,onUndo,onRedo,canUndo,canRedo,dataProtected,geometryAllowed,onAllowGeometry,ratio='16:9',inspectorLayout='floating',onAiPatchSelection,onDecomposeRasterLayer,defaultPaletteId,defaultWidthMm,clipboardScope,pendingText,onComposePanels,generatedSource,journalSelection,preferredWidth,requestedPalette,requestedVision}) {
  const host=useRef(null),viewport=useRef(null),rendered=useRef(null),gesture=useRef(null),current=useRef({}),fileInput=useRef(null),opacityPreview=useRef(new Map());
  // Color vision simulation filters only the displayed host, never the SVG, history or export.
  const [vision,setVision]=useState(null);
  const [activeLayer,setActiveLayer]=useState(null),[paletteId,setPaletteId]=useState(()=>normalizePublicationPaletteId(defaultPaletteId)||'tuyan'),[panel,setPanel]=useState(''),[formula,setFormula]=useState(null);
  useEffect(() => {
    const id=normalizePublicationPaletteId(requestedPalette?.id || defaultPaletteId);
    if (id) setPaletteId(id);
  }, [defaultPaletteId, requestedPalette]);
  const [selected,setSelected]=useState([]),[zoom,setZoom]=useState(1),[pan,setPan]=useState({x:0,y:0}),[panMode,setPanMode]=useState(false),[overlay,setOverlay]=useState(null),[textEdit,setTextEdit]=useState(null),[measure,setMeasure]=useState(0);
  const [fontReport,setFontReport]=useState([]),[objectsOpen,setObjectsOpen]=useState(false),[hover,setHover]=useState(null),[spacePan,setSpacePan]=useState(false),[inspector,setInspector]=useState('style'),[keepRatio,setKeepRatio]=useState(true),[gestureHint,setGestureHint]=useState('');
  const [marqueeMode,setMarqueeMode]=useState(false),[marquee,setMarquee]=useState(null),[snapEnabled,setSnapEnabled]=useState(true),[snapLines,setSnapLines]=useState([]),[guidesOpen,setGuidesOpen]=useState(false),[guidePreview,setGuidePreview]=useState(null),[guideMap,setGuideMap]=useState(null);
  const [brush,setBrush]=useState(null);
  const [anchorPreview,setAnchorPreview]=useState(null);
  const [pathSelection,setPathSelection]=useState({subpath:0,index:0}),[pathPreview,setPathPreview]=useState(null);
  const usingPan=panMode||spacePan;
  const parsed=useRef(null),requestedPath=useRef(null);
  const localTransaction=useSvgTransaction({svg,readOnly,dataProtected,geometryAllowed,onAllowGeometry,onChange:write});
  const transaction=parentTransaction||localTransaction;
  const blocked=readOnly||(dataProtected&&!geometryAllowed&&!onAllowGeometry);
  const onChange=(next,geometry=true,mergeKey)=>transaction.commit(next,{geometry,mergeKey});
  const mergeId=name=>JSON.stringify([name,...selected]);
  const safe=fn=>{try{return fn();}catch(error){onError(error.message);return undefined;}};
  const mutate=(fn,geometry=false,ids=selected,mergeKey)=>{
    if(readOnly)return;
    return safe(()=>onChange(changeSvg(svg,root=>{assertSvgEditable(root,ids);fn(root);}),geometry,mergeKey));
  };
  function transformNodes(ids,worldMatrix,source=svg) {
    const plan=captureTransforms(rendered.current,ids,elementMatrix);
    return changeSvg(source,plan.write(worldMatrix));
  }
  const transform=(matrix,mergeKey)=>{if(blocked){onError(ui('请先确认数据几何修改的影响。'));return;}safe(()=>onChange(transformNodes(selected,matrix),true,mergeKey));};
  function refreshOverlay(){
    const root=rendered.current,view=viewport.current;
    if(gesture.current?.type==='marquee')return;
    if(!root||!view||!selected.length){setOverlay(null);return;}
    safe(()=>{
      const nodes=selected.map(id=>findSvgNode(root,id)).filter(n=>n&&!svgLayerState(n).hidden);if(!nodes.length){setOverlay(null);return;}
      const index=svgIndex(root);
      const b=union(nodes.map(n=>cachedBounds(index,n,el=>bounds(el,root)))),m=root.getScreenCTM(),r=overlayOrigin(view);
      const tl=new DOMPoint(b.x,b.y).matrixTransform(m),br=new DOMPoint(b.x+b.width,b.y+b.height).matrixTransform(m);
      const points=nodes.length===1?connectorEnds(readConnector(nodes[0])):null;
      const anchorBox=nodes.length===1?nodeBox(svgIndex(root),nodes[0],n=>bounds(n,root)):null;
      const endpoints=points?[0,2].map(i=>{const p=new DOMPoint(points[i],points[i+1]).matrixTransform(nodes[0].getScreenCTM());return {x:p.x-r.left,y:p.y-r.top};}):[];
      setOverlay({left:tl.x-r.left,top:tl.y-r.top,width:br.x-tl.x,height:br.y-tl.y,box:b,endpoints,anchors:anchorBox?nodeAnchors(anchorBox):[]});
    });
  }
  function zoomTo(next,point){const changed=zoomAroundPoint(current.current.zoom,current.current.pan,next,point);setZoom(changed.zoom);setPan(changed.pan);setHover(null);}
  function previewObject(id){
    if(!id||current.current.panMode||gesture.current){setHover(null);return;}
    const n=findSvgNode(rendered.current,id);if(!n||svgLayerState(n).hidden||current.current.selected.includes(id)){setHover(null);return;}
    const r=n.getBoundingClientRect(),v=overlayOrigin(viewport.current);
    setHover(previous=>previous?.id===id&&previous.left===r.left-v.left&&previous.top===r.top-v.top&&previous.width===r.width&&previous.height===r.height?previous:{id,left:r.left-v.left,top:r.top-v.top,width:r.width,height:r.height,label:objectNames[n.localName]||n.localName});
  }
  function focusSelection(){
    if(!overlay)return;const v=viewport.current;
    let left=overlay.left,top=overlay.top,right=left+overlay.width,bottom=top+overlay.height;
    for(const h of arcHandles){left=Math.min(left,h.screen.x-18);top=Math.min(top,h.screen.y-18);right=Math.max(right,h.screen.x+18);bottom=Math.max(bottom,h.screen.y+18);}
    const ratio=Math.min((v.clientWidth-96)/Math.max(32,right-left),(v.clientHeight-96)/Math.max(32,bottom-top));
    const next=Math.min(8,Math.max(.25,zoom*ratio)),scale=next/zoom;
    setPan({x:(pan.x+v.clientWidth/2-(left+right)/2)*scale,y:(pan.y+v.clientHeight/2-(top+bottom)/2)*scale});setZoom(next);setHover(null);
  }
  function cancelGesture(){
    const g=gesture.current;gesture.current=null;if(g?.frame)cancelAnimationFrame(g.frame);setGestureHint('');setMarquee(null);setSnapLines([]);setGuidePreview(null);setPathPreview(null);setAnchorPreview(null);if(g?.type==='marquee')setSelected(g.previous);
    // Frames wrote the live nodes directly; put back the committed geometry.
    if(g?.touched&&svg){
      const original=svgIndex(parsed.current.root),view=svgIndex(rendered.current);
      view.worldBounds.clear();
      for(const id of g.plan?.ids||[g.id]){
        const from=original.byId.get(id),to=view.byId.get(id);
        if(!from||!to)continue;
        for(const name of ['transform','x1','y1','x2','y2','points','d']){
          if(from.hasAttribute(name))to.setAttribute(name,from.getAttribute(name));else to.removeAttribute(name);
        }
      }
    }
    setMeasure(n=>n+1);
  }
  function beginTextEdit(node){
    if(current.current.readOnly||!node)return;
    const reason=svgEditBlockReason(node);if(reason){setObjectsOpen(true);onError(reason);return;}
    const leaf=inlineOwner(node);
    if(!leaf){onError(ui('此文字包含复杂路径或混排，请选择一个独立文字片段。'));return;}
    const id=leaf.getAttribute('data-tuyan-id');if(!id)return;
    if(gesture.current?.frame)cancelAnimationFrame(gesture.current.frame);
    gesture.current=null;setSelected([id]);setTextEdit({id,value:inlineTextValue(leaf)});
  }
  function commitText(){
    if(!textEdit)return true;
    const {id,value}=textEdit,leaf=findSvgNode(rendered.current,id);
    if(!leaf)return false;
    if(inlineTextValue(leaf)!==value&&!mutate(root=>writeInlineText(findSvgNode(root,id),value),true,[id]))return false;
    if(pendingText)pendingText.current=null;
    setTextEdit(null);
    return true;
  }
  // A task switch or pagehide can happen while the textarea still has focus.
  // Give the owning autosave session a synchronous way to journal this edit
  // before it takes its final immutable snapshot.
  useLayoutEffect(()=>{
    if(!pendingText)return;
    pendingText.current=textEdit&&!readOnly?commitText:null;
    return ()=>{pendingText.current=null;};
  });
  function editFormula(node){
    if(current.current.readOnly||!node)return;
    const reason=svgEditBlockReason(node);if(reason){setObjectsOpen(true);onError(reason);return;}
    if(gesture.current?.frame)cancelAnimationFrame(gesture.current.frame);
    gesture.current=null;setTextEdit(null);setSelected([node.getAttribute('data-tuyan-id')]);
    setFormula({id:node.getAttribute('data-tuyan-id'),source:node.getAttribute(FORMULA_ATTR)||'',size:Number(node.getAttribute(FORMULA_SIZE))||24});setPanel('formula');
  }
  current.current={svg,readOnly,blocked,selected,marqueeMode,snapEnabled,panMode:usingPan,pan,zoom,mutate,transformNodes,onChange,onError,editFormula,brush};
  useEffect(()=>{
    const view=viewport.current;
    const wheel=event=>{event.preventDefault();if(gesture.current)return;const state=current.current;if(event.ctrlKey||event.metaKey){const r=view.getBoundingClientRect();zoomTo(state.zoom*Math.exp(-event.deltaY*.01),{x:event.clientX-r.left-r.width/2,y:event.clientY-r.top-r.height/2});}else setPan(p=>({x:p.x-event.deltaX,y:p.y-event.deltaY}));};
    const release=event=>{if(event.type==='blur'||event.code==='Space')setSpacePan(false);};
    view.addEventListener('wheel',wheel,{passive:false});window.addEventListener('keyup',release);window.addEventListener('blur',release);
    return()=>{if(gesture.current?.frame)cancelAnimationFrame(gesture.current.frame);view.removeEventListener('wheel',wheel);window.removeEventListener('keyup',release);window.removeEventListener('blur',release);};
  },[]);
  useLayoutEffect(()=>{
    if(!host.current)return;
    const shadow=host.current.shadowRoot||host.current.attachShadow({mode:'open'});
    if(gesture.current?.frame)cancelAnimationFrame(gesture.current.frame);
    shadow.replaceChildren();rendered.current=null;setBrush(null);gesture.current=null;setHover(null);setGestureHint('');setMarquee(null);setSnapLines([]);setGuidePreview(null);setPathPreview(null);setAnchorPreview(null);
    if(!svg){parsed.current=null;return;}
    try {
      parsed.current=parseSvg(svg);
      const displayRoot=parsed.current.root.cloneNode(true);
      // Keep metadata in the source/export, but never instantiate foreign metadata as live HTML.
      displayRoot.querySelectorAll('metadata').forEach(node=>node.remove());
      const root=document.importNode(displayRoot,true);
      // Shadow DOM contains document CSS; no SVG CSS can style the application.
      const style=document.createElement('style');style.textContent=SVG_CANVAS_STYLE;
      shadow.append(style,root);rendered.current=root;
      setSelected(previous=>{const ids=previous.filter(id=>findSvgNode(root,id));return ids.length===previous.length?previous:ids;});
      setActiveLayer(previous=>previous&&isSemanticLayer(findSvgNode(root,previous))?previous:null);opacityPreview.current.clear();
      const choose=(event)=>{
        let target=event.target;
        if(!(target instanceof window.Element))return null;
        if(event.type==='dblclick')return target.closest('tspan,text');
        // A marquee may select children inside a group; dragging one keeps that selection.
        if(event.type==='pointerdown'&&!event.altKey&&!event.shiftKey){const selectedNode=selectedDragTarget(root,target,current.current.selected);if(selectedNode)return selectedNode;}
        const owner=selectionOwner(root,target,event.altKey);
        if(event.altKey)return target.closest('text[data-tuyan-node],text[data-tuyan-edge]')||owner;
        return logicalTarget(root,target.closest('[data-tuyan-node],[data-tuyan-edge]')||owner);
      };
      root.addEventListener('pointermove',event=>{const n=choose(event);previewObject(n?.getAttribute('data-tuyan-id'));});
      root.addEventListener('pointerleave',()=>setHover(null));
      root.addEventListener('pointerdown',event=>{setHover(null);
        const state=current.current;if(state.marqueeMode||state.panMode||event.button===1||event.button===2)return;
        if(state.brush&&!state.readOnly){
          event.stopPropagation();
          const target=event.target.closest('text')||event.target.closest('[data-tuyan-id]');
          const id=target?.getAttribute('data-tuyan-id');
          if(id&&state.mutate(doc=>applyAppearance(doc,findSvgNode(doc,id),state.brush),false,[id]))setSelected([id]);
          setBrush(null);viewport.current.focus({preventScroll:true});return;
        }
        const node=choose(event),id=node?.getAttribute('data-tuyan-id');
        if(!id){setSelected([]);return;}
        const ids=event.shiftKey?(state.selected.includes(id)?state.selected.filter(x=>x!==id):[...state.selected,id]):state.selected.includes(id)?state.selected:[id];
        setSelected(ids);event.stopPropagation();viewport.current.focus({preventScroll:true});
        const editable=ids.every(id=>!svgEditBlockReason(findSvgNode(root,id)));
        if(!editable)setObjectsOpen(true);
        if(!state.readOnly&&!state.blocked&&editable&&!event.shiftKey && ids.length){
          gesture.current={type:'move',ids,start:{x:event.clientX,y:event.clientY},source:state.svg,inverse:root.getScreenCTM().inverse(),moved:false};
        }
      });
      root.addEventListener('dblclick',event=>{
        if(current.current.marqueeMode||current.current.panMode)return;
        const formulaNode=event.target instanceof window.Element?event.target.closest(`[${FORMULA_ATTR}]`):null;
        if(formulaNode&&root.contains(formulaNode)){current.current.editFormula(formulaNode);return;}
        const path=event.target.closest('path[data-tuyan-id]');
        if(path&&!current.current.readOnly&&!svgEditBlockReason(path)){
          const id=path.getAttribute('data-tuyan-id');
          requestedPath.current=current.current.selected.length===1&&current.current.selected[0]===id?null:id;setSelected([id]);setInspector('nodes');
          viewport.current.focus({preventScroll:true});return;
        }
        beginTextEdit(choose(event));
      });
      setMeasure(n=>n+1);
    }catch(error){onError(error.message);}
  },[svg,readOnly]);
  useEffect(()=>{
    let active=true;
    if(!rendered.current){setFontReport([]);return;}
    inspectSvgFonts(rendered.current).then(report=>{if(active)setFontReport(report);});
    return()=>{active=false;};
  },[svg,readOnly]);
  useLayoutEffect(()=>{if(rendered.current)svgIndex(rendered.current).worldBounds.clear();},[measure,fontReport]);
  useLayoutEffect(refreshOverlay,[selected,svg,zoom,pan,measure,fontReport,!!marquee]);
  // Measure after CSS pan/zoom has been applied, including when nothing is selected.
  useLayoutEffect(()=>{const m=rendered.current?.getScreenCTM?.(),r=viewport.current&&overlayOrigin(viewport.current);setGuideMap(m&&r?{m,...r}:null);},[svg,zoom,pan,measure]);
  useEffect(()=>{const observer=new ResizeObserver(()=>setMeasure(n=>n+1));if(viewport.current)observer.observe(viewport.current);return()=>observer.disconnect();},[]);
  useEffect(()=>{if(readOnly){cancelGesture();setTextEdit(null);}},[readOnly]);
  useEffect(()=>{
    const recoverTyping=event=>{
      if(!textEdit||readOnly)return;
      const existing=findSvgNode(rendered.current,textEdit.id);
      if(!existing||inlineTextValue(existing)===textEdit.value)return;
      // onChange journals synchronously before IndexedDB, including interrupted inline typing.
      commitText();
      if(event.type==='beforeunload'){event.preventDefault();event.returnValue='';}
    };
    window.addEventListener('beforeunload',recoverTyping,true);
    if(!pendingText)window.addEventListener('pagehide',recoverTyping);
    return()=>{
      window.removeEventListener('beforeunload',recoverTyping,true);
      window.removeEventListener('pagehide',recoverTyping);
    };
  },[textEdit,svg,readOnly]);
  const live=rendered.current;
  const guides=readSvgGuides(live),guidesVisible=live?.getAttribute('data-tuyan-guides-hidden')!=='true';
  const displayGuides=guidesVisible?guides.map(g=>guidePreview?.id===g.id?guidePreview:g):[];
  function guideStyle(g){if(!guideMap)return {};const {m,...r}=guideMap,p=new DOMPoint(g.axis==='x'?g.position:0,g.axis==='y'?g.position:0).matrixTransform(m);return g.axis==='x'?{left:p.x-r.left}:{top:p.y-r.top};}
  function updateGuide(id,position){mutate(root=>writeSvgGuides(root,readSvgGuides(root).map(g=>g.id===id?{...g,position}:g)),false,[]);}
  function addGuide(axis){const box=parsed.current?.box;if(box)mutate(root=>{addSvgGuide(root,axis,box[axis==='x'?0:1]+box[axis==='x'?2:3]/2);root.removeAttribute('data-tuyan-guides-hidden');},false,[]);}
  function beginMarquee(event){
    if(event.button!==0||usingPan||textEdit||!live)return;
    const path=event.nativeEvent.composedPath(),isBlank=event.target===viewport.current||(!path.some(n=>n?.getAttribute?.('data-tuyan-id'))&&path.includes(host.current));
    if(!marqueeMode&&!isBlank)return;
    if(!path.includes(host.current)&&event.target!==viewport.current&&!(event.target instanceof window.SVGElement))return;
    event.preventDefault();event.stopPropagation();setHover(null);viewport.current.focus({preventScroll:true});viewport.current.setPointerCapture(event.pointerId);
    const inverse=live.getScreenCTM().inverse();gesture.current={type:'marquee',start:{x:event.clientX,y:event.clientY},inverse,base:event.shiftKey?selected:[],previous:selected};
    const r=overlayOrigin(viewport.current);setMarquee({x:event.clientX-r.left,y:event.clientY-r.top,width:0,height:0});
  }
  const selectionIssue=useMemo(()=>live&&!marquee?selected.map(id=>svgEditBlockReason(findSvgNode(live,id))).find(Boolean)||'':'',[live,selected,!!marquee]);
  const node=selected.length===1&&live?findSvgNode(live,selected[0]):null;
  const textNodes=useMemo(()=>live&&!marquee?selected.map(id=>findSvgNode(live,id)).filter(n=>n&&['text','tspan'].includes(n.localName)):[],[live,selected,!!marquee]);
  const textSelection=textNodes.length>0&&textNodes.length===selected.length;
  const textAttr=name=>{const values=textNodes.map(n=>presentationValue(n,name,window.getComputedStyle(n)));return new Set(values).size===1?values[0]:'';};
  const family=textSelection?primaryFont(textAttr('font-family')):'';
  const bold=textSelection&&['bold','700'].includes(textAttr('font-weight'));
  const italic=textSelection&&textAttr('font-style')==='italic';
  const type=node?.localName;
  const special=node?.hasAttribute(FORMULA_ATTR)?'formula':node?.hasAttribute(ICON_ATTR)?'icon':'';
  const attr=name=>node?.style?.getPropertyValue(name)||node?.getAttribute(name)||(node&&window.getComputedStyle(node).getPropertyValue(name))||'';
  // Palette swatches paint the stroke of open lines and the fill of everything else.
  const strokeOnly=!special&&(['line','polyline'].includes(type)||(!!node&&attr('fill')==='none'&&!!attr('stroke')&&attr('stroke')!=='none'));
  const applyAttr=(name,value)=>mutate(root=>{
    if(name==='font-size'){
      const texts=selected.flatMap(id=>{const n=findSvgNode(root,id);return n.matches('text,tspan')?[n]:[...n.querySelectorAll('text,tspan')];});
      setTextSizes(texts,value);return;
    }
    (textSelection&&/^(font-|letter-spacing$|word-spacing$|text-anchor$)/.test(name)?selected.map(id=>findSvgNode(root,id)):topSelection(root,selected)).forEach(n=>{
    // Formulas re-render in their colour; icons paint with currentColor.
    if(n.hasAttribute(FORMULA_ATTR)&&['fill','stroke'].includes(name)&&value!=='none'){n.setAttribute('fill',String(value));replaceFormula(n,n.getAttribute(FORMULA_ATTR));}
    else if(n.hasAttribute(ICON_ATTR)&&['fill','stroke'].includes(name)&&value!=='none')setSvgAttribute(n,'color',value);
    else if(n.localName==='g'&&['fill','stroke','stroke-width','font-family','font-size'].includes(name)){
      for(const child of n.querySelectorAll('[data-tuyan-id]'))if(child.localName!=='g')setSvgAttribute(child,name,value);
    }else if(edgeId(n)&&name.startsWith('stroke')&&n.matches('path,polyline,line'))setConnectorPaint(root,n,name,value);
    else setSvgAttribute(n,name,value);
    });
  },false,selected,['fill','stroke','font-size','stroke-width'].includes(name)?mergeId(name):undefined);
  const route=useMemo(()=>readConnector(node),[node]),points=connectorEnds(route);
  const pathInfo=useMemo(()=>{
    if(type!=='path'||!svg)return {};
    try{return {model:parseEditablePath(node.getAttribute('d'))};}catch(error){return {error:error.message};}
  },[node]);
  const pathModel=pathPreview||pathInfo.model,pathMode=type==='path'&&inspector==='nodes'&&!!pathModel;
  const pathPart=Math.min(pathSelection.subpath,(pathModel?.subpaths.length||1)-1),pathIndex=Math.min(pathSelection.index,(pathModel?.subpaths[pathPart]?.nodes.length||1)-1);
  const pathPoint={...pathSelection,subpath:pathPart,index:pathIndex};
  const arcSegments=pathModel?.subpaths.flatMap((part,subpath)=>part.segments.flatMap((segment,index)=>segment.type==='A'?[{subpath,index,segment}]:[]))||[];
  const activeArc=arcSegments.find(a=>a.subpath===pathPart&&a.index===pathIndex)||arcSegments.find(a=>a.subpath===pathPart&&((a.index+1)%pathModel.subpaths[pathPart].nodes.length)===pathIndex)||arcSegments[0];
  const arcPart=activeArc&&pathModel.subpaths[activeArc.subpath];
  const arcShape=activeArc&&arcGeometry(arcPart.nodes[activeArc.index],arcPart.nodes[(activeArc.index+1)%arcPart.nodes.length],activeArc.segment);
  const arcFrame=activeArc&&arcEditFrame(arcPart.nodes[activeArc.index],arcPart.nodes[(activeArc.index+1)%arcPart.nodes.length],activeArc.segment);
  const arcHandles=pathMode&&guideMap?arcParameterHandles(arcFrame,node?.getScreenCTM(),guideMap):[];
  function applyArc(changes){if(!geometry())return;safe(()=>{const next=updatePathArc(pathInfo.model,activeArc.subpath,activeArc.index,changes);mutate(root=>findSvgNode(root,selected[0]).setAttribute('d',serializeEditablePath(next)),true);});}
  let inspectorAvoid=overlay?{left:overlay.left-24,top:overlay.top-44,right:overlay.left+overlay.width+24,bottom:overlay.top+overlay.height+24}:null;
  if(inspectorAvoid&&pathMode&&guideMap&&node){for(const h of pathHandles(pathModel,pathPart,pathIndex)){const p=new DOMPoint(h.point.x,h.point.y).matrixTransform(node.getScreenCTM());inspectorAvoid.left=Math.min(inspectorAvoid.left,p.x-guideMap.left-20);inspectorAvoid.top=Math.min(inspectorAvoid.top,p.y-guideMap.top-20);inspectorAvoid.right=Math.max(inspectorAvoid.right,p.x-guideMap.left+20);inspectorAvoid.bottom=Math.max(inspectorAvoid.bottom,p.y-guideMap.top+20);}}
  if(inspectorAvoid){for(const h of arcHandles){inspectorAvoid.left=Math.min(inspectorAvoid.left,h.screen.x-25);inspectorAvoid.top=Math.min(inspectorAvoid.top,h.screen.y-25);inspectorAvoid.right=Math.max(inspectorAvoid.right,h.screen.x+25);inspectorAvoid.bottom=Math.max(inspectorAvoid.bottom,h.screen.y+25);}}

  useEffect(()=>{setInspector(type==='path'&&requestedPath.current===selected[0]?'nodes':textSelection?'text':selected.length>1?'arrange':points?'arrow':'style');requestedPath.current=null;setPathSelection({subpath:0,index:0});setPathPreview(null);},[selected.join('|'),type]);
  const geometry=()=>{if(selectionIssue){onError(selectionIssue);return false;}if(blocked){onError(ui('请先确认数据几何修改的影响。'));return false;}return true;};
  function snapContext(ids){
    const root=rendered.current,m=root.getScreenCTM(),[x,y,width,height]=parsed.current.box;
    return {references:[...snapReferences(root,ids,n=>bounds(n,root)),{x,y,width,height}],guides:root.getAttribute('data-tuyan-guides-hidden')==='true'?[]:readSvgGuides(root),threshold:{x:6/Math.hypot(m.a,m.b),y:6/Math.hypot(m.c,m.d)}};
  }
  function beginScale(event,handle,x,y){
    event.stopPropagation();event.preventDefault();setHover(null);
    safe(()=>{const inverse=live.getScreenCTM().inverse(),plan=captureTransforms(live,selected,elementMatrix);gesture.current={type:'scale',ids:selected,handle,uniform:keepRatio,clientStart:{x:event.clientX,y:event.clientY},start:new DOMPoint(event.clientX,event.clientY).matrixTransform(inverse),origin:{x:overlay.box.x+overlay.box.width*x,y:overlay.box.y+overlay.box.height*y},source:svg,box:overlay.box,inverse,plan,...snapContext(plan.ids)};viewport.current.setPointerCapture(event.pointerId);});
  }
  function beginEndpoint(event,index){
    event.stopPropagation();event.preventDefault();setHover(null);
    safe(()=>{
      const screen=live.getScreenCTM(),inverse=screen.inverse();
      const plan=captureEndpoint(live,node,index,elementMatrix);
      const context=snapContext(plan.ids);
      gesture.current={type:'endpoint',source:svg,id:selected[0],index,inverse,plan,
        clientStart:{x:event.clientX,y:event.clientY},start:new DOMPoint(event.clientX,event.clientY).matrixTransform(inverse),
        origin:plan.start,scale:{x:Math.hypot(screen.a,screen.b),y:Math.hypot(screen.c,screen.d)},
        targets:type==='polygon'?[]:anchorTargets(live,n=>bounds(n,live),n=>visibleSvgObject(n,live)),...context};
      viewport.current.setPointerCapture(event.pointerId);
    });
  }
  function setEndpointCoordinate(i,v){
    const end=i>1?1:0,values=[...points];values[i]=v;
    mutate(root=>{
      const n=findSvgNode(root,selected[0]),plan=captureEndpoint(root,n,end);
      const point={x:values[end*2],y:values[end*2+1]};
      // Coordinate fields are in the shaft's own coordinate system.
      plan.write(applyMatrix(documentMatrix(n,root),point.x,point.y))(root);
      bindEndpoint(root,n,end);
    },true);
  }
  function beginPathPoint(event,selection){
    event.stopPropagation();event.preventDefault();if(!geometry()||readOnly)return;
    setPathSelection(selection);setHover(null);viewport.current.focus({preventScroll:true});
    safe(()=>{const inverse=live.getScreenCTM().inverse(),localToWorld=elementMatrix(node,live),p=selection.control?pathModel.subpaths[selection.subpath].segments[selection.segment][selection.control]:pathModel.subpaths[selection.subpath].nodes[selection.index];gesture.current={type:'path-point',source:svg,id:selected[0],model:pathModel,selection,inverse,worldToLocal:localToWorld.inverse(),clientStart:{x:event.clientX,y:event.clientY},start:new DOMPoint(event.clientX,event.clientY).matrixTransform(inverse),origin:new DOMPoint(p.x,p.y).matrixTransform(localToWorld),...snapContext(selected)};viewport.current.setPointerCapture(event.pointerId);});
  }
  function beginArcParameter(event,kind){
    event.stopPropagation();event.preventDefault();if(event.button!==0||!geometry()||readOnly||!activeArc)return;
    setHover(null);viewport.current.focus({preventScroll:true});
    safe(()=>{const inverse=node.getScreenCTM().inverse();gesture.current={type:'arc-parameter',source:svg,id:selected[0],model:pathModel,subpath:activeArc.subpath,index:activeArc.index,kind,inverse,start:new DOMPoint(event.clientX,event.clientY).matrixTransform(inverse),clientStart:{x:event.clientX,y:event.clientY}};viewport.current.setPointerCapture(event.pointerId);});
  }
  function updatePath(operation){
    if(!geometry()||!pathInfo.model)return;
    safe(()=>{
      const index=pathIndex,part=pathPart,next=operation==='add'?splitPathSegment(pathInfo.model,part,index):deletePathNode(pathInfo.model,part,index);
      if(mutate(root=>findSvgNode(root,selected[0]).setAttribute('d',serializeEditablePath(next)),true))setPathSelection({subpath:part,index:operation==='add'?index+1:Math.min(index,next.subpaths[part].nodes.length-1)});
    });
  }
  // Geometry drags never serialize the document while the pointer moves:
  // pointermove keeps only the latest pointer, one animation frame computes
  // the new attribute values and writes them onto the live nodes, overlay,
  // snap lines and hints, and pointerup turns the final values into a single
  // clean draft. `write` is the same edit for the live and the parsed document.
  function finishGesture(event){
    const g=gesture.current;
    if(g?.frame){cancelAnimationFrame(g.frame);g.frame=0;applyGesture(g,g.pending);}
    gesture.current=null;setGestureHint('');setMarquee(null);setSnapLines([]);setGuidePreview(null);setPathPreview(null);setAnchorPreview(null);
    if(viewport.current?.hasPointerCapture(event.pointerId))viewport.current.releasePointerCapture(event.pointerId);
    if(g?.type==='marquee'){if(!g.moved)setSelected(g.base);return;}
    if(g?.write && !current.current.readOnly&&g.source===current.current.svg){safe(()=>{assertSvgEditable(rendered.current,g.type==='guide'?[]:g.ids||(g.id?[g.id]:selected));try{current.current.onChange(changeSvg(g.source,root=>{
      g.write(root);
      if(g.type==='endpoint')bindEndpoint(root,findSvgNode(root,g.id),g.index,g.binding);
    }),g.type!=='guide');}catch(e){gesture.current=g;cancelGesture();throw e;}});}
    else if(g?.moved)setMeasure(n=>n+1);
  }
  function applyGesture(g,p){
    const state=current.current;
    if(!p||gesture.current&&gesture.current!==g)return;
    if(g.type==='guide'){
      if(state.readOnly)return;const point=new DOMPoint(p.clientX,p.clientY).matrixTransform(g.inverse),position=Number((g.guide.position+point[g.guide.axis]-g.start[g.guide.axis]).toFixed(3));
      // Guides preview as an overlay; the document attribute is written once on release.
      g.moved=true;setGuidePreview({...g.guide,position});g.write=root=>writeSvgGuides(root,readSvgGuides(root).map(item=>item.id===g.guide.id?{...item,position}:item));return;
    }
    if(state.readOnly||state.blocked)return;
    safe(()=>{
      let write;
      const transforms=matrix=>{
        g.plan??=captureTransforms(rendered.current,g.ids,elementMatrix);
        return g.plan.write(matrix);
      };
      if(g.type==='move'){
        const start=new DOMPoint(g.start.x,g.start.y).matrixTransform(g.inverse),end=new DOMPoint(p.clientX,p.clientY).matrixTransform(g.inverse);
        // Calculate against original matrices, not last frame's temporary render.
        if(!g.plan){
          const root=rendered.current;
          g.plan=captureTransforms(root,g.ids,elementMatrix);
          g.box=union(g.plan.representatives.map(n=>bounds(n,root)));
          Object.assign(g,snapContext(g.plan.ids));
        }
        let delta={x:end.x-start.x,y:end.y-start.y};
        if(state.snapEnabled&&!p.altKey){delta=snapTranslation(g.box,delta,g.references,g.guides,g.threshold);setSnapLines(delta.lines);}else setSnapLines([]);
        write=transforms(new DOMMatrix().translate(delta.x,delta.y));
      } else if(g.type==='path-point'){
        const point0=new DOMPoint(p.clientX,p.clientY).matrixTransform(g.inverse);let point={x:g.origin.x+point0.x-g.start.x,y:g.origin.y+point0.y-g.start.y};
        // Control handles stay free; only anchors use the existing alignment toggle.
        if(!g.selection.control&&state.snapEnabled&&!p.altKey){point=snapPoint(point,g.references,g.guides,g.threshold);setSnapLines(point.lines);}else setSnapLines([]);
        const local=new DOMPoint(point.x,point.y).matrixTransform(g.worldToLocal),next=movePathPoint(g.model,g.selection,local),d=serializeEditablePath(next);
        write=root=>findSvgNode(root,g.id).setAttribute('d',d);setPathPreview(next);setGestureHint(g.selection.control?ui('控制柄'):ui('节点'));
      } else if(g.type==='arc-parameter'){
        const part=g.model.subpaths[g.subpath],point=new DOMPoint(p.clientX,p.clientY).matrixTransform(g.inverse);
        const changes=dragArcParameter(part.nodes[g.index],part.nodes[(g.index+1)%part.nodes.length],part.segments[g.index],g.kind,g.start,point,p.shiftKey);
        const next=updatePathArc(g.model,g.subpath,g.index,changes),d=serializeEditablePath(next);
        write=root=>findSvgNode(root,g.id).setAttribute('d',d);setPathPreview(next);
        setGestureHint(g.kind==='rotation'?`${changes.rotation.toFixed(1)}°${changes.limited?ui(' · 半径随固定端点修正'):''}`:`${g.kind==='rx'?ui('半径 X'):ui('半径 Y')} ${(g.kind==='rx'?changes.rx:changes.ry).toFixed(2)}${changes.limited?ui(' · 已达固定端点下限'):''}`);
      } else if(g.type==='endpoint'){
        const point0=new DOMPoint(p.clientX,p.clientY).matrixTransform(g.inverse);let point={x:g.origin.x+point0.x-g.start.x,y:g.origin.y+point0.y-g.start.y};
        const snap=state.snapEnabled&&!p.altKey;
        const target=snap?nearestAnchor(g.targets,point,g.scale):null;
        setAnchorPreview(target);
        g.binding=target?.snap?target:null;
        if(g.binding){point=target.anchor;setSnapLines([]);}
        else if(snap){point=snapPoint(point,g.references,g.guides,g.threshold);setSnapLines(point.lines);}
        else setSnapLines([]);
        write=g.plan.write(point);
      } else if(g.type==='scale'){
        const point0=new DOMPoint(p.clientX,p.clientY).matrixTransform(g.inverse),point={x:point0.x-g.start.x+g.origin.x,y:point0.y-g.start.y+g.origin.y},uniform=p.shiftKey||g.uniform;
        const r=state.snapEnabled&&!p.altKey?snapResize(g.box,g.handle,point,uniform,g.references,g.guides,g.threshold):resizeFromHandle(g.box,g.handle,point,uniform);setSnapLines(r.lines||[]);
        write=transforms(new DOMMatrix().translate(r.x,r.y).scale(r.sx,r.sy).translate(-r.x,-r.y));setGestureHint(`${Math.round(g.box.width*r.sx)} × ${Math.round(g.box.height*r.sy)}`);
      } else if(g.type==='rotate'){
        const point=new DOMPoint(p.clientX,p.clientY).matrixTransform(g.inverse),angle=rotationDelta(g.start,point,g.centre,p.shiftKey);
        write=transforms(new DOMMatrix().translate(g.centre.x,g.centre.y).rotate(angle).translate(-g.centre.x,-g.centre.y));setGestureHint(`${Math.round(angle)}°`);
      }
      if(!write)return;
      g.moved=true;g.touched=true;write(rendered.current);
      if(!g.plan)svgIndex(rendered.current).worldBounds.delete(g.id);
      g.write=write;refreshOverlay();
    });
  }
  function moveGesture(event){
    const g=gesture.current;if(!g)return;
    if(g.type==='pan'){setPan({x:g.pan.x+event.clientX-g.start.x,y:g.pan.y+event.clientY-g.start.y});return;}
    const state=current.current;
    if(g.type==='marquee'){
      if(Math.hypot(event.clientX-g.start.x,event.clientY-g.start.y)<3&&!g.moved)return;
      g.moved=true;const r=overlayOrigin(viewport.current);setMarquee(rectangleBetween({x:g.start.x-r.left,y:g.start.y-r.top},{x:event.clientX-r.left,y:event.clientY-r.top}));
      const box=rectangleBetween(new DOMPoint(g.start.x,g.start.y).matrixTransform(g.inverse),new DOMPoint(event.clientX,event.clientY).matrixTransform(g.inverse));
      safe(()=>{
        g.candidates??=marqueeCandidates(rendered.current,n=>bounds(n,rendered.current));
        const ids=[...new Set([...g.base,...selectMarquee(g.candidates,box)])];
        setSelected(previous=>previous.length===ids.length&&ids.every((id,i)=>id===previous[i])?previous:ids);
      });return;
    }
    if(g.type==='guide'?state.readOnly:state.readOnly||state.blocked)return;
    if(g.type==='move'){
      if(Math.hypot(event.clientX-g.start.x,event.clientY-g.start.y)<3&&!g.moved)return;
      if(!g.moved)safe(()=>viewport.current.setPointerCapture(event.pointerId));
      g.moved=true;
    } else if(['scale','endpoint','path-point','arc-parameter'].includes(g.type)&&!g.moved&&Math.hypot(event.clientX-g.clientStart.x,event.clientY-g.clientStart.y)<3)return;
    g.moved=true;g.pending={clientX:event.clientX,clientY:event.clientY,altKey:event.altKey,shiftKey:event.shiftKey};
    if(!g.frame)g.frame=requestAnimationFrame(()=>{g.frame=0;if(gesture.current===g)applyGesture(g,g.pending);});
  }
  function align(axis,mode){
    if(!geometry())return;
    safe(()=>{
      const plan=captureTransforms(live,selected,elementMatrix),nodes=plan.representatives,boxes=nodes.map(n=>bounds(n,live)),all=union(boxes);
      const size=axis==='x'?'width':'height';
      const shifts=boxes.map(b=>all[axis]-b[axis]+(mode==='center'?(all[size]-b[size])/2:mode==='end'?all[size]-b[size]:0));
      const moves=new Map(nodes.map((n,i)=>[n,new DOMMatrix().translate(axis==='x'?shifts[i]:0,axis==='y'?shifts[i]:0)]));
      onChange(changeSvg(svg,plan.write(moves)));
    });
  }
  function distribute(axis){
    if(!geometry())return;
    safe(()=>{
      const plan=captureTransforms(live,selected,elementMatrix);
      const size=axis==='x'?'width':'height',items=plan.representatives.map(n=>({n,b:bounds(n,live)})).sort((a,b)=>a.b[axis]-b.b[axis]);if(items.length<3)return;
      const total=items.at(-1).b[axis]+items.at(-1).b[size]-items[0].b[axis],gap=(total-items.reduce((s,i)=>s+i.b[size],0))/(items.length-1);let cursor=items[0].b[axis];
      const moves=new Map(items.map(({n,b})=>{
        const delta=cursor-b[axis];cursor+=b[size]+gap;
        return [n,new DOMMatrix().translate(axis==='x'?delta:0,axis==='y'?delta:0)];
      }));
      onChange(changeSvg(svg,plan.write(moves)));
    });
  }
  function addObject(kind){
    let id;
    const reference=textNodes[0]||live?.querySelector('text');
    const fontFamily=reference?window.getComputedStyle(reference).fontFamily:'sans-serif';
    if(mutate(root=>{const layer=insertionLayer(root,{selectedId:selected[0],activeLayerId:activeLayer});id=addSvgObject(root,kind,{fontFamily});placeInLayer(root,id,layer);},true,[])){
      setSelected([id]);setPanMode(false);setMarqueeMode(false);
      if(kind==='text')setTextEdit({id,value:'双击修改文字'});
    }
  }
  /** Adds a node built in canvas coordinates to the current layer and selects it. */
  function insertObject(prefix,build){
    let id;
    const next=mutate(root=>{const layer=insertionLayer(root,{selectedId:selected[0],activeLayerId:activeLayer}),node=build(root);id=freshId(root,prefix);node.setAttribute('data-tuyan-id',id);placeInLayer(root,id,layer);},true,[]);
    if(next){setSelected([id]);setPanMode(false);setMarqueeMode(false);}
    return next;
  }
  async function importRaster(file){
    if(!file||readOnly)return;
    try{
      const image=await readRasterFile(file);let ids;
      if(mutate(root=>{ids=insertRasterLayer(root,image);},true,[])){setActiveLayer(ids.layerId);setSelected([ids.imageId]);setObjectsOpen(true);}
    }catch(error){onError(error.message);}
  }
  function submitFormula(source,size){
    if(formula?.id){
      if(mutate(root=>{const n=findSvgNode(root,formula.id);replaceFormula(n,source,size);},source!==formula.source,[formula.id])){setFormula(null);setPanel('');}
    }else if(insertObject('ty-formula',root=>insertFormula(root,source,{size}))){setFormula(null);setPanel('');}
  }
  const togglePanel=name=>{setPanel(previous=>previous===name?'':name);if(name==='formula')setFormula(null);};
  function fitCanvas(padding){
    if(!live)return;
    safe(()=>{const box=fitToContent(contentBounds(live),padding);mutate(root=>setCanvasViewBox(root,box),true,[]);});
  }
  function applyPreset(preset){
    mutate(root=>{if(preset.widthMm)setPhysicalWidth(root,preset.widthMm);else setCanvasViewBox(root,expandToRatio(readViewBox(root),preset.ratio));},!preset.widthMm,[]);
  }
  function addPanelLabels(style){
    if(!live)return;
    safe(()=>{
      const used=[...live.querySelectorAll(`[${PANEL_LABEL_ATTR}]`)].map(n=>n.getAttribute(PANEL_LABEL_ATTR));
      const panels=topSelection(live,selected).filter(n=>!n.hasAttribute(PANEL_LABEL_ATTR));
      const targets=panels.length?readingOrder(panels.map(n=>({box:bounds(n,live)}))):[{box:null}];
      const reference=live.querySelector(`text:not([${PANEL_LABEL_ATTR}])`),fontFamily=reference?window.getComputedStyle(reference).fontFamily||undefined:undefined;
      const ids=[];
      const next=mutate(root=>{
        const layer=topLevelContent(root).find(n=>isSemanticLayer(n)&&n.getAttribute('data-tuyan-layer')==='panel'&&!svgEditBlockReason(n))||insertionLayer(root,{activeLayerId:activeLayer});
        for(const target of targets){
          const text=panelLabelText(nextPanelIndex(used),style);used.push(text);
          const node=addPanelLabel(root,{x:target.box?.x,y:target.box?.y,text,fontFamily});
          const id=freshId(root,'ty-panel-label');node.setAttribute('data-tuyan-id',id);placeInLayer(root,id,layer);ids.push(id);
        }
      },true,[]);
      if(next)setSelected(ids);
    });
  }
  function arrangePanels(layoutId){
    if(!geometry())return;
    safe(()=>{
      const plan=captureTransforms(live,selected,elementMatrix);
      const cells=panelCells(parsed.current.box,layoutId),items=readingOrder(plan.representatives.map(n=>({n,box:bounds(n,live)})));
      if(items.length>cells.length)throw new Error(`${ui('此布局最多放')} ${cells.length} ${ui('个对象，请减少所选对象。')}`);
      const moves=new Map(items.map(({n,box},i)=>{
        const fit=fitIntoCell(box,cells[i]);
        return [n,new DOMMatrix().translate(fit.tx,fit.ty).scale(fit.scale)];
      }));
      onChange(changeSvg(svg,plan.write(moves)));
    });
  }
  function previewLayerOpacity(id,value){
    const n=findSvgNode(rendered.current,id);if(!n)return;
    const saved=opacityPreview.current;
    if(value===null){if(saved.has(id)){n.style.opacity=saved.get(id);saved.delete(id);}return;}
    if(!saved.has(id))saved.set(id,n.style.opacity);
    n.style.opacity=String(value);
  }
  const layerActions={
    active:activeLayer,paletteId,onPaletteChange:setPaletteId,
    onActivate:setActiveLayer,
    onCreate:()=>{let id;if(mutate(root=>{id=createSvgLayer(root,{position:'front'});},true,[]))setActiveLayer(id);},
    onOrganize:()=>mutate(root=>{assertSvgResourceEditable(root);organizeSvgLayers(root);},true,[]),
    onRename:(id,name)=>mutate(root=>renameSvgLayer(root,id,name),false,[]),
    onRole:(id,role)=>mutate(root=>setSvgLayerRole(root,id,role),false,[]),
    onDelete:id=>{if(mutate(root=>deleteSvgLayer(root,id),true,[])){setActiveLayer(null);setSelected([]);setTextEdit(null);}},
    onMove:(id,direction)=>mutate(root=>moveSvgLayer(root,id,direction),true,[id]),
    onOpacity:(id,value)=>{previewLayerOpacity(id,null);mutate(root=>setSvgLayerOpacity(root,id,value),false,[id]);},
    onPreviewOpacity:previewLayerOpacity,
    onSelectAll:id=>{const ids=safe(()=>svgLayerMemberIds(rendered.current,id));if(ids?.length){setSelected(ids);setPanMode(false);setMarqueeMode(false);}},
    onRecolor:(id,paint)=>mutate(root=>recolorSvgLayer(root,id,paint),false,[id]),
    onPalette:(id,colors)=>mutate(root=>applyPaletteToLayer(root,id,colors),false,[id]),
    onTypography:(id,typography)=>mutate(root=>setSvgLayerTypography(root,id,typography),false,[id]),
    onMoveObjects:(ids,layerId)=>mutate(root=>moveObjectsToLayer(root,ids,layerId),true,ids),
    onDecompose:onDecomposeRasterLayer&&((id)=>safe(()=>{transaction.check({ids:[id]});onDecomposeRasterLayer(id);})),
  };
  const layerTargets=useMemo(()=>live?listSvgLayers(live).filter(layer=>layer.kind!=='raster'&&!layer.locked&&!layer.hidden):[],[live]);
  function pasteObjects(source){
    let ids;
    if(mutate(root=>{ids=pasteSelection(root,source);},true,[])){
      setSelected(ids);setPanMode(false);setMarqueeMode(false);
      viewport.current.focus({preventScroll:true});
    }
  }
  function matchAppearance(key){
    const matches=safe(()=>similarObjects(live,node,key));
    if(matches?.length){setSelected(matches);setInspector('style');viewport.current.focus({preventScroll:true});}
  }
  function duplicateObjects(){
    let ids=[];
    if(mutate(root=>{ids=duplicateSvgObjects(root,selected);},true))setSelected(ids);
  }
  function deleteObjects(){
    if(mutate(root=>deleteSvgObjects(root,selected),true)){setSelected([]);setTextEdit(null);}
  }
  const gradients=live?svgIndex(live).gradients:[];
  const fillId=attr('fill').match(/url\(["']?#([^)'" ]+)/)?.[1];
  const gradient=gradients.find(g=>g.id===fillId);
  const physical=live&&physicalSize(live);
  return <div className={`svg-editor${inspectorLayout==='side'?' has-side-inspector':''}`} onKeyDown={event=>{
    if(event.target.matches('input,textarea,select')||event.target.isContentEditable)return;
    if(event.code==='Space'&&event.target===viewport.current){event.preventDefault();setSpacePan(true);return;}
    if(readOnly)return;
    if(event.key==='Escape'&&brush){event.preventDefault();setBrush(null);return;}
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='c'&&selected.length){
      event.preventDefault();safe(()=>copyObjects(parsed.current.root,selected,clipboardScope));return;
    }
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='v'){
      const source=copiedObjects(clipboardScope);
      if(source){event.preventDefault();pasteObjects(source);}return;
    }
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='z'){event.preventDefault();event.shiftKey?onRedo():onUndo();}
    if((event.metaKey||event.ctrlKey)&&event.key.toLowerCase()==='d'&&selected.length){event.preventDefault();duplicateObjects();}
    if(['Delete','Backspace'].includes(event.key)&&selected.length){event.preventDefault();if(pathMode)updatePath('delete');else deleteObjects();}
    if(event.key==='Enter'&&type==='path'&&!event.target.closest('button')&&!selectionIssue){
      event.preventDefault();setInspector('nodes');return;
    }
    if(event.key==='Escape'&&(selected.length||gesture.current)){
      event.preventDefault();event.stopPropagation();
      if(type==='path'&&inspector==='nodes'){cancelGesture();setInspector(points?'arrow':'style');return;}
      const previous=gesture.current?.type==='marquee'?gesture.current.previous:[];cancelGesture();setSelected(previous);setTextEdit(null);setHover(null);}
    if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(event.key)&&selected.length){event.preventDefault();const step=event.shiftKey?10:1,dx=event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0,dy=event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0;if(pathMode){if(!geometry())return;safe(()=>{const selection=pathSelection.control&&pathInfo.model.subpaths[pathPart].segments[pathSelection.segment]?.[pathSelection.control]?pathPoint:{subpath:pathPart,index:pathIndex},p=selection.control?pathInfo.model.subpaths[pathPart].segments[selection.segment][selection.control]:pathInfo.model.subpaths[pathPart].nodes[pathIndex],m=elementMatrix(node,live),world=new DOMPoint(p.x,p.y).matrixTransform(m),local=new DOMPoint(world.x+dx,world.y+dy).matrixTransform(m.inverse()),next=movePathPoint(pathInfo.model,selection,local);mutate(root=>findSvgNode(root,selected[0]).setAttribute('d',serializeEditablePath(next)),true,selected,mergeId('point-'+JSON.stringify(selection)));});}else transform(new DOMMatrix().translate(dx,dy),mergeId('nudge'));}
  }}>
    {guidesOpen&&<div className="svg-guides-panel" role="region" aria-label={ui("辅助线设置")}>
      <div className="svg-tool-row"><strong>{ui('辅助线')}</strong><button type="button" disabled={readOnly||!live||guides.length>=100} onClick={()=>addGuide('x')}>{ui('＋ 垂直')}</button><button type="button" disabled={readOnly||!live||guides.length>=100} onClick={()=>addGuide('y')}>{ui('＋ 水平')}</button><button type="button" disabled={readOnly||!guides.length} aria-pressed={guidesVisible} onClick={()=>mutate(root=>{if(guidesVisible)root.setAttribute('data-tuyan-guides-hidden','true');else root.removeAttribute('data-tuyan-guides-hidden');},false,[])}>{guidesVisible?ui('隐藏辅助线'):ui('显示辅助线')}</button><button type="button" disabled={readOnly||!guides.length} onClick={()=>mutate(root=>writeSvgGuides(root,[]),false,[])}>{ui('清空辅助线')}</button><button type="button" aria-label={ui("收起辅助线设置")} onClick={()=>setGuidesOpen(false)}>{ui('收起')}</button></div>
      {guides.length>0&&<div className="svg-guide-list">{guides.map((g,i)=><div key={g.id}><Field label={`${g.axis==='x'?ui('垂直'):ui('水平')}${ui('辅助线')} ${i+1}`} type="number" value={g.position} disabled={readOnly} onApply={position=>updateGuide(g.id,position)}/><button type="button" disabled={readOnly} aria-label={`${ui('删除辅助线')} ${i+1}`} onClick={()=>mutate(root=>writeSvgGuides(root,readSvgGuides(root).filter(item=>item.id!==g.id)),false,[])}>×</button></div>)}</div>}
      <InfoTip label={ui("辅助线说明")}>{ui('拖动线上的坐标标签可调整位置。随草稿保存，不画入导出图；隐藏后不参与吸附。')}</InfoTip>
    </div>}
    {panel==='formula'&&<SvgFormulaDialog key={formula?.id||'new'} initial={formula?.source||''} initialSize={formula?.size||Math.max(14,Math.round(Math.min(parsed.current?.box[2]||600,parsed.current?.box[3]||400)*.05))} editing={!!formula?.id} disabled={readOnly} onSubmit={submitFormula} onClose={()=>{setPanel('');setFormula(null);}}/>}
    {panel==='icons'&&<SvgIconLibrary disabled={readOnly} onInsert={item=>insertObject('ty-icon',root=>insertScientificIcon(root,item))} onClose={()=>setPanel('')}/>}
    {panel==='source'&&svg&&<SvgSourceDrawer generatedSource={generatedSource} svg={svg} readOnly={readOnly} revision={transaction.revision} onClose={()=>setPanel('')} onApply={(next,base)=>{
      transaction.commit(next,{base,external:true});setSelected([]);setTextEdit(null);
    }}/>}
    {panel==='canvas'&&parsed.current&&<SvgCanvasPanel onComposePanels={onComposePanels} journalSelection={journalSelection} preferredWidth={preferredWidth??defaultWidthMm} box={parsed.current.box} physical={live?physicalSize(live):null} readOnly={readOnly} selectedCount={selected.length} onViewBox={box=>mutate(root=>setCanvasViewBox(root,box),true,[])} onPreset={applyPreset} onClearPhysical={()=>mutate(root=>clearPhysicalSize(root),false,[])} onFit={fitCanvas} onPanelLabels={addPanelLabels} onArrange={arrangePanels} onClose={()=>setPanel('')}/>}
    <div className={`svg-editing-area${objectsOpen?' with-objects':''}`}>
      <div className="svg-tool-rail" role="toolbar" aria-label={ui("画布常用工具")}>
        <ToolButton icon={MousePointer2} label={ui("选择对象")} aria-pressed={!panMode&&!marqueeMode} onClick={()=>{setPanMode(false);setMarqueeMode(false);}}>{ui('选择')}</ToolButton>
        <ToolButton icon={BoxSelect} label={ui("框选多个对象")} aria-pressed={marqueeMode&&!panMode} onClick={()=>{setMarqueeMode(!marqueeMode);setPanMode(false);}} title={ui("拖框完整圈住对象 · Shift 追加")}>{ui('框选')}</ToolButton>
        <ToolButton icon={Hand} label={ui("平移")} aria-pressed={panMode} onClick={()=>{setPanMode(!panMode);setMarqueeMode(false);}} title={ui("拖动画布 · 空格临时平移")}>{ui('平移')}</ToolButton>
        <span className="svg-rail-divider"/>
        <ToolButton icon={Type} label={ui("＋ 文字")} disabled={readOnly} onClick={()=>addObject('text')}>{ui('文字')}</ToolButton>
        <SvgToolMenu label={ui("形状")} icon={Shapes} disabled={readOnly} className="svg-rail-menu">{[['rect',ui('矩形')],['roundrect',ui('圆角矩形')],['ellipse',ui('椭圆')],['circle',ui('圆形')]].map(([kind,label])=><button type="button" key={kind} disabled={readOnly} onClick={()=>addObject(kind)}><SvgShapeIcon kind={kind}/><span>{label}</span></button>)}</SvgToolMenu>
        <SvgToolMenu label={ui("线条")} icon={Spline} disabled={readOnly} className="svg-rail-menu">{[['line',ui('直线')],['arrow',ui('箭头')],['curve',ui('贝塞尔曲线')],['arc',ui('椭圆弧')]].map(([kind,label])=><button type="button" key={kind} disabled={readOnly} onClick={()=>addObject(kind)}><SvgShapeIcon kind={kind}/><span>{label}</span></button>)}</SvgToolMenu>
        <ToolButton icon={ImagePlus} label={ui("导入图片层")} disabled={readOnly} title={ui("导入 PNG / JPEG / WebP 为独立图层")} onClick={()=>fileInput.current?.click()}>{ui('图片层')}</ToolButton>
        <input ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" hidden aria-label={ui("选择图片文件")} onChange={event=>{const file=event.target.files?.[0];event.target.value='';void importRaster(file);}}/>
        <ToolButton icon={Sigma} label={ui("公式")} disabled={readOnly} aria-expanded={panel==='formula'} aria-pressed={panel==='formula'} title={ui("LaTeX 公式 · 双击公式可再次编辑")} onClick={()=>togglePanel('formula')}>{ui('公式')}</ToolButton>
        <ToolButton icon={FlaskConical} label={ui("科研素材")} disabled={readOnly} aria-expanded={panel==='icons'} aria-pressed={panel==='icons'} onClick={()=>togglePanel('icons')}>{ui('素材')}</ToolButton>
        <span className="svg-rail-divider"/>
        <ToolButton icon={Layers} label={ui("图层 / 对象")} aria-expanded={objectsOpen} aria-pressed={objectsOpen} onClick={()=>setObjectsOpen(!objectsOpen)}>{ui('图层')}</ToolButton>
      </div>

    {objectsOpen&&<SvgObjectTree root={live} selected={selected} readOnly={readOnly} onLock={(id,locked)=>mutate(root=>setSvgLocked(root,id,locked),false,[])} onHide={(id,hidden)=>mutate(root=>setSvgHidden(root,id,hidden),true,[])} onSort={(id,target,position)=>mutate(root=>sortSvgObject(root,id,target,position),true,[id])} onHover={previewObject} layers={layerActions} onClose={()=>setObjectsOpen(false)} onSelect={(id,multi)=>{setSelected(previous=>multi?(previous.includes(id)?previous.filter(value=>value!==id):[...previous,id]):[id]);setPanMode(false);setMarqueeMode(false);}}/>}
    <div ref={viewport} className={`svg-viewport${brush?' is-brushing':''}${usingPan?' is-panning':marqueeMode?' is-marquee':''}`} onPointerDownCapture={beginMarquee} tabIndex={0} aria-label={ui("SVG 直接编辑画布")} onPointerDown={event=>{
      event.currentTarget.focus({preventScroll:true});if(usingPan||event.button===1){event.preventDefault();gesture.current={type:'pan',pan,start:{x:event.clientX,y:event.clientY}};event.currentTarget.setPointerCapture(event.pointerId);}
      else if(event.target===event.currentTarget)setSelected([]);
    }} onPointerMove={moveGesture} onPointerUp={finishGesture} onPointerCancel={cancelGesture} onLostPointerCapture={event=>{if(event.target===event.currentTarget&&gesture.current)cancelGesture();}} onContextMenu={e=>e.preventDefault()}>
      <ColorblindPill vision={vision} onReset={()=>setVision(null)}/>
      <div className="svg-paper" style={{transform:`translate(${pan.x}px,${pan.y}px) scale(${zoom})`,aspectRatio:parsed.current?`${parsed.current.box[2]} / ${parsed.current.box[3]}`:ratio==='auto'?'16 / 9':ratio.replace(':',' / ')}}><div ref={host} className="svg-document-host" data-testid="svg-document-host" style={vision?{filter:vision.filter}:undefined}/>{!svg&&<span className="svg-empty-label">{ui('SVG 画布')}</span>}</div>
      {displayGuides.map((g,i)=><div key={g.id} className={`svg-guide-line axis-${g.axis}`} style={guideStyle(g)}><button type="button" style={g.axis==='x'&&overlay&&overlay.top+overlay.height/2>(viewport.current?.clientHeight||0)/2?{top:'auto',bottom:4}:undefined} aria-label={`${ui('拖动')}${g.axis==='x'?ui('垂直'):ui('水平')}${ui('辅助线')} ${i+1}`} disabled={readOnly||usingPan} title={ui("拖动调整辅助线位置")} onPointerDown={event=>{event.preventDefault();event.stopPropagation();setHover(null);const inverse=live.getScreenCTM().inverse();gesture.current={type:'guide',source:svg,guide:g,inverse,start:new DOMPoint(event.clientX,event.clientY).matrixTransform(inverse)};viewport.current.setPointerCapture(event.pointerId);}}>{g.axis==='x'?'X':'Y'} {Math.round(g.position*10)/10}</button></div>)}
      {snapLines.map(g=><div key={g.axis} className={`svg-snap-line axis-${g.axis}`} style={guideStyle(g)}/>)}
      {marquee&&<div className="svg-marquee" style={{left:marquee.x,top:marquee.y,width:marquee.width,height:marquee.height}}/>}
      {!blocked&&!selectionIssue&&!marquee&&!pathMode&&guideMap&&(anchorPreview?.anchors||overlay?.anchors)?.map(anchor=>{
        const p=new DOMPoint(anchor.x,anchor.y).matrixTransform(guideMap.m);
        return <span key={anchor.side} aria-hidden="true" className={`svg-connector-anchor${anchorPreview?.snap&&anchorPreview.anchor===anchor?' is-snapped':''}`}
          style={{left:p.x-guideMap.left,top:p.y-guideMap.top}}/>;
      })}
      {overlay&&!marquee&&<div className={`svg-selection${selectionIssue?' is-protected':''}`} style={{left:overlay.left,top:overlay.top,width:Math.max(1,overlay.width),height:Math.max(1,overlay.height)}}>
        <span className="svg-selection-label">{gestureHint||`${selected.length>1?selected.length+ui(' 个对象'):objectNames[type]||type}${selectionIssue?ui(' · 已保护'):''}`}</span>
        {!blocked&&!selectionIssue&&!pathMode&&!usingPan&&!marqueeMode&&<>
          {!points&&overlay.box.width>0&&overlay.box.height>0&&resizeHandles.map(([handle,x,y,label])=><button type="button" key={handle} className={`svg-scale-handle handle-${handle}`} style={{left:`${x*100}%`,top:`${y*100}%`,transform:`translate(${x===0?'-100%':x===1?'0':'-50%'},${y===0?'-100%':y===1?'0':'-50%'})`}} aria-label={(globalSite ? 'Resize ' : ui('缩放：')) + ui(label)} title={ui("拖动缩放并吸附 · Shift 保持比例 · Alt 临时关闭吸附")} onPointerDown={event=>beginScale(event,handle,x,y)}/>)}
          <button type="button" className="svg-rotate-handle" aria-label={ui("拖动旋转选中对象")} title={ui("拖动旋转 · Shift 按 15° 吸附")} onPointerDown={event=>{event.stopPropagation();setHover(null);const inverse=live.getScreenCTM().inverse();gesture.current={type:'rotate',source:svg,inverse,start:new DOMPoint(event.clientX,event.clientY).matrixTransform(inverse),centre:{x:overlay.box.x+overlay.box.width/2,y:overlay.box.y+overlay.box.height/2},ids:selected};viewport.current.setPointerCapture(event.pointerId);}}><RotateCw size={14}/></button>
        </>}
      </div>}
      {hover&&<div className="svg-hover-outline" style={{left:hover.left,top:hover.top,width:Math.max(1,hover.width),height:Math.max(1,hover.height)}}><span>{hover.label}</span></div>}
      {!blocked&&!selectionIssue&&!pathMode&&!usingPan&&!marqueeMode&&overlay?.endpoints.map((p,index)=><button type="button" key={index} className={`svg-endpoint endpoint-${index}`} style={{left:p.x,top:p.y}} aria-label={`${ui('箭头')}${index?ui('终'):ui('起')}${ui('点')}`} title={`${ui('拖动')}${index?ui('终'):ui('起')}${ui('点并吸附 · Alt 临时关闭吸附')}`} onPointerDown={event=>beginEndpoint(event,index)}><span>{index?ui('终'):ui('起')}</span></button>)}
      {pathMode&&!blocked&&!selectionIssue&&!usingPan&&!marqueeMode&&guideMap&&<SvgPathNodes model={pathModel} selection={pathPoint} matrix={node?.getScreenCTM()} origin={guideMap} onPointDown={beginPathPoint} arcHandles={arcHandles} onArcDown={beginArcParameter}/>}
      {textEdit&&!readOnly&&<SvgInlineEditor value={textEdit.value} onChange={value=>setTextEdit({...textEdit,value})} onCommit={commitText} onCancel={()=>setTextEdit(null)}
        style={{left:Math.max(4,Math.min(overlay?.left||20,(viewport.current?.clientWidth||400)-240)),top:Math.max(8,(overlay?.top||40)-8)}}/>}
    </div>
    <div className="svg-inspector-slot">
    {inspectorLayout==='side'&&(!selected.length||readOnly||selectionIssue)&&<div className="svg-inspector-empty">
      <strong>{selected.length?ui('对象属性'):ui('画布')}</strong>
      {readOnly||selectionIssue?<span>{readOnly?ui('执行期间暂不可编辑'):selectionIssue}</span>:<>
        <span>{physical?[physical.widthMm,physical.heightMm].join(' × ')+' mm':parsed.current?.box.slice(2).join(' × ')+' px'}</span>
        <button type="button" onClick={()=>togglePanel('canvas')}>{ui('调整尺寸与拼版')}</button>
        <button type="button" onClick={()=>setObjectsOpen(true)}>{ui('查看图层')}</button>
      </>}
    </div>}
    {selected.length>0&&!readOnly&&!selectionIssue&&!marquee&&<SvgInspector layout={inspectorLayout} viewport={viewport} avoid={inspectorAvoid} selectionKey={`${selected.join('|')}:${inspector}`} interacting={!!gesture.current?.moved||!!textEdit}>
      <div className="svg-inspector-heading"><strong>{selected.length>1?`${selected.length} ${ui('个对象')}`:objectNames[type]||type}</strong>{special==='formula'&&<ToolButton icon={Sigma} label={ui("编辑公式")} onClick={()=>editFormula(node)}/>}{onAiPatchSelection&&<ToolButton icon={Sparkles} label={ui("AI 修改所选")} onClick={()=>safe(()=>{transaction.check({ids:selected});onAiPatchSelection([...selected],{root:rendered.current,bounds});})}/>}<ToolButton icon={Copy} label={ui("复制")} disabled={readOnly||!!selectionIssue} onClick={duplicateObjects} title={ui("复制选中对象（Ctrl / ⌘ D）")}/><ToolButton icon={Trash2} label={ui("删除")} disabled={readOnly||!!selectionIssue} onClick={deleteObjects} title={ui("删除选中对象（Delete / Backspace）")}/></div>
      {node&&node.matches('text,tspan,rect,circle,ellipse,polygon,line,polyline,path,use')&&<div className="svg-quick-format">
        <ToolButton icon={Paintbrush} label={ui("格式刷")} title={ui("吸取格式后点选目标 · Esc 取消")} aria-pressed={!!brush} onClick={()=>safe(()=>{
          setBrush(brush?null:sampleAppearance(node));setMarqueeMode(false);setPanMode(false);viewport.current.focus({preventScroll:true});
        })}>{ui('格式刷')}</ToolButton>
        <MenuSelect aria-label={ui("选择同类")} value="" onChange={e=>matchAppearance(e.target.value)}>
          <option disabled value="">{ui('选择同类')}</option>
          <option value="fill" disabled={strokeOnly||attr('fill')==='none'}>{ui('相同填充色')}</option>
          <option value="stroke" disabled={attr('stroke')==='none'}>{ui('相同描边色')}</option>
          {textSelection&&<option value="font-size">{ui('相同字号')}</option>}
        </MenuSelect>
      </div>}
      <div className="svg-property-tabs" role="group" aria-label={ui("对象属性分组")}>{[['style',Palette,ui('外观')],...(textSelection?[['text',Type,ui('文字')]]:[]),['transform',Move,ui('位置与尺寸')],...(type==='path'?[['nodes',Spline,ui('节点')]]:[]),...(points?[['arrow',ArrowUpRight,ui('箭头与端点')]]:[]),...(selected.length>1||type==='g'?[['arrange',AlignHorizontalJustifyCenter,ui('排列与分组')]]:[]),...(gradient?[['gradient',Palette,ui('渐变色标')]]:[])].map(([key,Icon,label])=><ToolButton key={key} icon={Icon} label={label} title={`${label} ${ui('· 再次点击收起')}`} aria-pressed={inspector===key} onClick={()=>setInspector(inspector===key?'':key)}>{label}</ToolButton>)}</div>
      <div className="svg-property-section" hidden={inspector!=='style'}>{special?<SvgColorField label={special==='formula'?ui('公式颜色'):ui('图标颜色')} value={special==='formula'?node.getAttribute('fill')||'':node.getAttribute('color')||''} onApply={v=>v!=='none'&&applyAttr('fill',v)}/>:<><SvgColorField entityBindings={entityBindings} disabled={readOnly} label={ui("填充")} value={attr('fill')} onApply={v=>applyAttr('fill',v||'none')}/><SvgColorField entityBindings={entityBindings} disabled={readOnly} label={ui("描边")} value={attr('stroke')} onApply={v=>applyAttr('stroke',v||'none')}/></>}<SvgPaletteSwatches paletteId={paletteId} onPalette={setPaletteId} onPick={color=>applyAttr(strokeOnly?'stroke':'fill',color)}/><Field label={ui("线宽")} type="number" min="0" step="0.1" max="100" printProperty="stroke-width" scale={printScale(live,node,defaultWidthMm,'stroke-width')} value={parseFloat(attr('stroke-width')||'1')} onApply={v=>Number.isFinite(v)&&v>=0&&applyAttr('stroke-width',v)}/><Field label={ui("透明度")} type="number" min="0" max="1" step="0.1" value={attr('opacity')||1} onApply={v=>v>=0&&v<=1&&applyAttr('opacity',v)}/></div>
      {textSelection&&<div className="svg-property-section" hidden={inspector!=='text'}>
        <div className="svg-segments" role="group" aria-label={ui("文字样式")}>
          <ToolButton icon={Bold} label={ui("粗体")} aria-pressed={bold} onClick={()=>applyAttr('font-weight',bold?'400':'700')}/>
          <ToolButton icon={Italic} label={ui("斜体")} aria-pressed={italic} onClick={()=>applyAttr('font-style',italic?'normal':'italic')}/>
        </div>
        <ControlField label={ui("常用字体")}><MenuSelect aria-label={ui("常用字体")} value={typefaces.includes(family)?family:''} onChange={e=>applyAttr('font-family',e.target.value)}>
          <option value="" disabled>{ui('自定义')}</option>
          {typefaces.map(name=><option key={name} value={name}>{name}</option>)}
        </MenuSelect></ControlField>
        <Field label={ui("字体")} value={textAttr('font-family')} placeholder={ui("混合字体")} onApply={v=>v.trim()&&mutate(root=>selected.forEach(id=>setSvgAttribute(findSvgNode(root,id),'font-family',v)))}/><Field label={ui("字号")} type="number" printProperty="font-size" scale={printScale(live,node,defaultWidthMm,'font-size')} min="1" max="500" value={parseFloat(textAttr('font-size'))||''} onApply={v=>v>0&&v<=500&&applyAttr('font-size',v)}/><ControlField label={<>{ui('文字对齐')}</>}><MenuSelect aria-label={ui("文字对齐")} value={textAttr('text-anchor')} onChange={e=>applyAttr('text-anchor',e.target.value)}><option value="" disabled>{ui('混合')}</option><option value="start">{ui('左')}</option><option value="middle">{ui('中')}</option><option value="end">{ui('右')}</option></MenuSelect></ControlField>{node&&<button type="button" disabled={!inlineOwner(node)} onClick={()=>beginTextEdit(node)}>{ui('改字')}</button>}<details><summary>{ui('字重与间距')}</summary><div className="svg-tool-row"><Field label={ui("字重")} value={textAttr('font-weight')} placeholder={ui("如 400 / 700")} onApply={v=>/^(normal|bold|[1-9]\d{0,2}|1000)$/.test(v)&&applyAttr('font-weight',v)}/><ControlField label={<>{ui('字形')}</>}><MenuSelect aria-label={ui("字形")} value={textAttr('font-style')} onChange={e=>applyAttr('font-style',e.target.value)}><option value="" disabled>{ui('混合')}</option><option value="normal">{ui('正体')}</option><option value="italic">{ui('斜体')}</option><option value="oblique">{ui('倾斜')}</option></MenuSelect></ControlField>{[['letter-spacing',ui('字距')],['word-spacing',ui('词距')]].map(([name,label])=><Field key={name} label={label} value={textAttr(name)} placeholder={ui("如 0.5px / normal")} onApply={v=>{if(/^(normal|[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:px|em|pt)?)$/.test(v))applyAttr(name,v==='normal'||/[a-z]$/.test(v)?v:`${v}px`);else onError(ui('间距请填写 normal 或 px、em、pt 数值。'));}}/>)}</div><InfoTip label={ui("文字间距说明")}>{ui('间距会影响文字占用宽度；已有 tspan 的位置与上下标保持不变。')}</InfoTip></details><ToolButton icon={Type} label={ui("选择全部文字")} onClick={()=>setSelected([...live.querySelectorAll('text,tspan')].filter(n=>n.hasAttribute('data-tuyan-id')&&!svgEditBlockReason(n)).map(n=>n.getAttribute('data-tuyan-id')))}>{ui('选择全部文字')}</ToolButton></div>}
      <div className="svg-property-section" hidden={inspector!=='transform'}>{overlay&&<>{[['x',ui('位置 X')],['y',ui('位置 Y')],['width',ui('宽度')],['height',ui('高度')]].map(([key,label])=><Field key={key} label={label} type="number" value={Number(overlay.box[key].toFixed(2))} disabled={blocked||((key==='width'||key==='height')&&overlay.box[key]<=0)} onApply={value=>{if(!Number.isFinite(value))return;const b=overlay.box;if(key==='x'||key==='y')transform(new DOMMatrix().translate(key==='x'?value-b.x:0,key==='y'?value-b.y:0));else if(value>0){const scale=value/b[key];transform(new DOMMatrix().translate(b.x,b.y).scale(key==='width'||keepRatio?scale:1,key==='height'||keepRatio?scale:1).translate(-b.x,-b.y));}}}/>)}<label className="svg-ratio-toggle"><input type="checkbox" checked={keepRatio} onChange={e=>setKeepRatio(e.target.checked)}/>{ui('等比缩放')}</label></>}<Field label={ui("旋转增量°")} type="number" value="0" onApply={v=>{if(Number.isFinite(v)&&overlay){const b=overlay.box;transform(new DOMMatrix().translate(b.x+b.width/2,b.y+b.height/2).rotate(v).translate(-b.x-b.width/2,-b.y-b.height/2));}}}/><InfoTip label={ui("位置与尺寸说明")}>{ui('位置与尺寸为画布坐标中的外接框。等比缩放优先保留比例，冲突的目标不会同时吸附。')}</InfoTip></div>
      {points&&<div className="svg-property-section" hidden={inspector!=='arrow'}>
        <SvgConnectorTools node={node} route={route} mutate={mutate} blocked={blocked} dashed={!!attr('stroke-dasharray')&&attr('stroke-dasharray')!=='none'}/>
        {[ui('起点 X'),ui('起点 Y'),ui('终点 X'),ui('终点 Y')].map((label,i)=><Field key={label} label={label} type="number" disabled={blocked} value={Number(points[i].toFixed(2))} onApply={v=>setEndpointCoordinate(i,v)}/>)}
      </div>}
      {type==='path'&&<div className="svg-property-section" hidden={inspector!=='nodes'}>{pathInfo.error?<span className="svg-small" role="status">{pathInfo.error}</span>:pathModel&&<><ControlField label={<>{ui('选中节点')}</>}><MenuSelect aria-label={ui("选中路径节点")} value={`${pathPart}:${pathIndex}`} onChange={e=>{const [subpath,index]=e.target.value.split(':').map(Number);setPathSelection({subpath,index});}}>{pathModel.subpaths.flatMap((part,s)=>part.nodes.map((p,n)=><option key={`${s}:${n}`} value={`${s}:${n}`}>{ui('路径')} {s+1} {ui('· 节点')} {n+1}</option>))}</MenuSelect></ControlField><button type="button" disabled={blocked||!pathModel.subpaths[pathPart].segments[pathIndex]} title={ui("在选中节点后的线段中点新增，保持原曲线形状")} onClick={()=>updatePath('add')}>{ui('＋ 节点')}</button><button type="button" disabled={blocked||!!pathNodeDeleteReason(pathModel,pathPart,pathIndex)} title={pathNodeDeleteReason(pathModel,pathPart,pathIndex)||ui('重新连接相邻线段，会改变曲线形状')} onClick={()=>updatePath('delete')}>{ui('删除节点')}</button><InfoTip label={ui("路径节点说明")}>{ui('拖动方形端点或圆形控制柄。新增保持曲线形状；删除会改变曲线。')}{attr('marker-mid')&&attr('marker-mid')!=='none'?ui(' 中间箭头标记会随节点数变化。'):''}</InfoTip>
      {activeArc&&<div className="svg-arc-properties"><ControlField label={<>{ui('圆弧段')}</>}><MenuSelect aria-label={ui("圆弧段")} value={`${activeArc.subpath}:${activeArc.index}`} onChange={e=>{const [subpath,index]=e.target.value.split(':').map(Number);setPathSelection({subpath,index});}}>{arcSegments.map(a=><option key={`${a.subpath}:${a.index}`} value={`${a.subpath}:${a.index}`}>{ui('路径')} {a.subpath+1} {ui('· 弧')} {a.index+1}</option>)}</MenuSelect></ControlField>
      {[['rx',ui('半径 X')],['ry',ui('半径 Y')],['rotation',ui('轴旋转°')]].map(([key,label])=><Field key={key} label={label} type="number" min={key==='rotation'?undefined:0} value={activeArc.segment[key]} disabled={blocked} onApply={v=>applyArc({[key]:v})}/>)}
      <ControlField label={<>{ui('圆弧方向')}</>}><MenuSelect aria-label={ui("圆弧方向")} disabled={blocked} value={activeArc.segment.sweep} onChange={e=>applyArc({sweep:Number(e.target.value)})}><option value="1">{ui('正向（sweep 1）')}</option><option value="0">{ui('反向（sweep 0）')}</option></MenuSelect></ControlField>
      <ControlField label={<>{ui('弧线大小')}</>}><MenuSelect aria-label={ui("弧线大小")} disabled={blocked} value={activeArc.segment.largeArc} onChange={e=>applyArc({largeArc:Number(e.target.value)})}><option value="0">{ui('小弧')}</option><option value="1">{ui('大弧')}</option></MenuSelect></ControlField>
      <details><summary>{ui('圆弧端点坐标')}</summary><div className="svg-tool-row">{[0,1].flatMap(offset=>['x','y'].map(axis=>{const index=(activeArc.index+offset)%arcPart.nodes.length;return <Field key={`${offset}${axis}`} label={`${ui('圆弧')}${offset?ui('终'):ui('起')}${ui('点')} ${axis.toUpperCase()}`} type="number" value={arcPart.nodes[index][axis]} disabled={blocked} onApply={v=>safe(()=>{if(!geometry())return;const next=movePathPoint(pathInfo.model,{subpath:activeArc.subpath,index},{...arcPart.nodes[index],[axis]:v});mutate(root=>findSvgNode(root,selected[0]).setAttribute('d',serializeEditablePath(next)),true);})}/>;}))}</div></details>
      <InfoTip label={ui("圆弧编辑说明")}>{ui('拖动 X / Y 柄调有效半径，↻ 柄调角度（Shift 按 15°）。端点固定，虚线从两端中点量起。')}{arcFrame?.restoring?ui('退化为直线：拖柄恢复椭圆。'):''}{ui('原生 A · 半径、端点及方向按局部坐标；镜像变换会反转视觉方向。')}{arcShape.kind==='empty'?ui('端点重合，圆弧不可见。'):arcShape.kind==='line'?ui('零半径按直线显示，仍保留 A。'):arcShape.corrected?`${ui('半径不足，SVG 有效半径为')} ${arcShape.rx.toFixed(2)} × ${arcShape.ry.toFixed(2)}${ui('；输入值保留。')}`:''}</InfoTip>
      {pathNodeDeleteReason(pathModel,pathPart,pathIndex).includes(ui('圆弧'))&&<p className="svg-small">{pathNodeDeleteReason(pathModel,pathPart,pathIndex)}</p>}</div>}
      </>}</div>}
      {gradient&&<div className="svg-property-section" hidden={inspector!=='gradient'}><p className="svg-small">{ui('修改会同步影响使用此渐变的对象。')}</p>{[...gradient.querySelectorAll('stop')].map((stop,i)=><div className="svg-tool-row" key={i}><Field label={`${ui('色标')} ${i+1} ${ui('颜色')}`} value={stop.style.getPropertyValue('stop-color')||stop.getAttribute('stop-color')} onApply={v=>mutate(root=>{assertSvgResourceEditable(root);const g=[...root.querySelectorAll('linearGradient,radialGradient')].find(g=>g.id===fillId);setSvgAttribute(g.querySelectorAll('stop')[i],'stop-color',v);})}/><Field label={`${ui('色标')} ${i+1} ${ui('位置')}`} value={stop.getAttribute('offset')} onApply={v=>mutate(root=>{assertSvgResourceEditable(root);const g=[...root.querySelectorAll('linearGradient,radialGradient')].find(g=>g.id===fillId);g.querySelectorAll('stop')[i].setAttribute('offset',v);})}/></div>)}</div>}
      <div className="svg-property-section" hidden={inspector!=='arrange'}><div className="svg-tool-row"><button type="button" disabled={selected.length<2} onClick={()=>mutate(root=>groupSvg(root,selected),true)}>{ui('分组')}</button><button type="button" disabled={type!=='g'} onClick={()=>mutate(root=>ungroupSvg(root,selected),true)}>{ui('取消分组')}</button><button type="button" onClick={()=>mutate(root=>reorderSvgLayers(root,selected,'front'),true)}>{ui('置顶')}</button><button type="button" onClick={()=>mutate(root=>reorderSvgLayers(root,selected,'back'),true)}>{ui('置底')}</button>{layerTargets.length>0&&<MenuSelect aria-label={ui("移动到图层")} value="" onChange={e=>e.target.value&&layerActions.onMoveObjects(selected,e.target.value)}><option value="" disabled>{ui('移动到图层…')}</option>{layerTargets.map(layer=><option key={layer.id} value={layer.id}>{layer.name}</option>)}</MenuSelect>}{[['x','start',ui('左对齐')],['x','center',ui('水平居中')],['x','end',ui('右对齐')],['y','start',ui('顶对齐')],['y','center',ui('垂直居中')],['y','end',ui('底对齐')]].map(([axis,mode,label])=><button type="button" key={label} disabled={selected.length<2||blocked} onClick={()=>align(axis,mode)}>{label}</button>)}<button type="button" disabled={selected.length<3||blocked} onClick={()=>distribute('x')}>{ui('水平分布')}</button><button type="button" disabled={selected.length<3||blocked} onClick={()=>distribute('y')}>{ui('垂直分布')}</button></div></div>
    </SvgInspector>}
    </div>
    </div>
    <div className="svg-view-bar">
      {dataProtected&&!readOnly&&<div className="svg-guard-badge">
        <label><input type="checkbox" aria-label={ui("允许修改数据图几何")} checked={!!geometryAllowed} disabled={readOnly||!onAllowGeometry} onChange={e=>e.target.checked?safe(()=>transaction.check({geometry:true})):onAllowGeometry(false)}/>{geometryAllowed?ui('允许改动几何'):ui('数据保护')}</label>
        <InfoTip label={ui("数据保护说明")}>{ui('移动、增删、缩放或改动数值标签可能使数据失真，原始数据不会同步改变。')}</InfoTip>
      </div>}
      <div className="svg-tool-group" role="toolbar" aria-label={ui("画布查看与历史")}>
        <ToolButton icon={Undo2} label={ui("撤销")} disabled={readOnly||!canUndo} onClick={onUndo}/><ToolButton icon={Redo2} label={ui("重做")} disabled={readOnly||!canRedo} onClick={onRedo}/>
      </div>
      <div className="svg-tool-group svg-alignment-tools" role="toolbar" aria-label={ui("吸附与辅助线")}>
        <ToolButton icon={Magnet} label={ui("对齐吸附")} aria-pressed={snapEnabled} onClick={()=>setSnapEnabled(!snapEnabled)} title={ui("移动、缩放和箭头端点对齐边缘、中心与辅助线 · Alt 临时关闭")}>{ui('吸附')}</ToolButton>
        <ToolButton icon={Ruler} label={ui("辅助线")} aria-expanded={guidesOpen} aria-pressed={guidesOpen} onClick={()=>setGuidesOpen(!guidesOpen)}>{ui('辅助线')}</ToolButton>
      </div>
      <div className="svg-tool-group" role="toolbar" aria-label={ui("色觉模拟预览")}><ColorblindPreviewControl requestedVision={requestedVision} vision={vision} onChange={setVision} disabled={!svg}/></div>
      <div className="svg-tool-group" role="toolbar" aria-label={ui("画布与源码")}>
        <ToolButton icon={Frame} label={ui("画布与拼版")} aria-expanded={panel==='canvas'} aria-pressed={panel==='canvas'} disabled={!svg} title={ui("画布尺寸、期刊预设、裁切与多面板拼版")} onClick={()=>togglePanel('canvas')}>{ui('画布')}</ToolButton>
        <ToolButton icon={Code2} label={ui("SVG 源码")} aria-expanded={panel==='source'} aria-pressed={panel==='source'} disabled={!svg} onClick={()=>togglePanel('source')}>{ui('源码')}</ToolButton>
      </div>
      <div className="svg-tool-group svg-zoom-tools" role="toolbar" aria-label={ui("画布缩放")}>
        <ToolButton icon={ZoomOut} label={ui("缩小画布")} onClick={()=>zoomTo(zoom/1.25)}/>
        <MenuSelect aria-label={ui("画布缩放比例")} value={zoom} onChange={e=>zoomTo(Number(e.target.value))}>{![.25,.5,.75,1,1.5,2,4,8].includes(zoom)&&<option value={zoom}>{Math.round(zoom*100)}%</option>}{[.25,.5,.75,1,1.5,2,4,8].map(z=><option key={z} value={z}>{z*100}%</option>)}</MenuSelect>
        <ToolButton icon={ZoomIn} label={ui("放大画布")} onClick={()=>zoomTo(zoom*1.25)}/>
        <ToolButton icon={Scan} label={ui("适合画布")} onClick={()=>{setZoom(1);setPan({x:0,y:0});setHover(null);}} title={ui("显示整张画布（100% 为适配视口）")}/>
        <ToolButton icon={Focus} label={ui("聚焦所选")} disabled={!overlay} onClick={focusSelection}/>
      </div>
    <SvgToolMenu label={ui("帮助")} icon={CircleHelp} className="svg-editor-help">
    {fontReport.length>0&&<details className="svg-compatibility"><summary>{ui('字体与外部查看')}</summary><p>{fontReport.map(f=>`${f.family}（${({available:ui('本机可定位'),generic:ui('通用字体族'),unresolved:ui('未定位'),unknown:ui('未能检测')})[f.status]}）`).join('；')}</p><p>{ui('仅探测当前浏览器的本地字体名，不保证字形覆盖或 Inkscape 能找到同一字体。导出保留可编辑文字，不嵌入字体；外部查看需使用相同字体文件，缩放、抗锯齿与色彩管理仍可能产生显示差异。')}</p></details>}
    <p className="svg-small">{ui('框选完整圈住对象（部分圈住组时选择组内对象）· Shift 追加框选 / 点选 · 移动、缩放和箭头端点吸附边缘、中心与辅助线，Alt 临时关闭 · Alt 单击组内对象 · 方向键微移 · 双击路径或按 Enter 编辑节点 · Esc 退出节点 · 双击文字 · Ctrl/⌘ Z 撤销 · Ctrl/⌘ D 原位复制 · Ctrl/⌘ C / V 跨画布复制粘贴 · Delete 删除 · 平移工具或滚轮查看')}{readOnly?ui(' · 当前仅查看'):''}</p>

    </SvgToolMenu></div>
    {selected.length>0&&!readOnly&&selectionIssue&&<p className="svg-notice" role="status">{selectionIssue}<button type="button" onClick={()=>setObjectsOpen(true)}>{ui('打开对象列表')}</button></p>}

    {fontReport.some(f=>f.status==='unresolved')&&<p className="svg-notice svg-warning" role="status">{ui('浏览器未能定位字体名：')}{fontReport.filter(f=>f.status==='unresolved').map(f=>f.family).join('、')}{ui('。可能正在使用替代字体，字形和字距会变化；可选择文字后指定两端都安装的字体。原字体声明未被自动替换。')}</p>}

  </div>;
}
