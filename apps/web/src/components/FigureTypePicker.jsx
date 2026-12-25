import { ui } from '../lib/siteText.js';
import {Suspense, useId, useRef, useState} from 'react'
import {createPortal} from 'react-dom'
import {ChevronDown, Shapes, X} from 'lucide-react'
import AccessibleDialog from './AccessibleDialog'
import {getFigureType, figureTypePath} from '../../../../packages/figure-taxonomy/src/index.js'
import {lazyWithRetry} from '../lib/chunkRecovery.js'
import './figureTypePicker.css'

// The collapsed trigger is always on screen in drawing settings; the picker
// and its ~300 kB of preview metadata load on intent (hover, focus or press).
export const loadFigureTypeDialog = () => import('./FigureTypeDialog.jsx')
const FigureTypeDialog = lazyWithRetry(loadFigureTypeDialog)
const preloadFigureTypeDialog = () => { loadFigureTypeDialog().catch(() => {}) }

function FigureTypeDialogLoading({onClose, returnFocusRef}) {
 const title=useId()
 return createPortal(<AccessibleDialog open onClose={onClose} labelledBy={title} returnFocusRef={returnFocusRef} className="figure-type-dialog is-loading" backdropClassName="figure-picker-backdrop tw-nested-backdrop">
  <header className="figure-picker-head"><h2 id={title}>{ui('选择科研图型')}</h2><button type="button" className="figure-dialog-close" aria-label={ui("关闭图类选择")} onClick={onClose}><X size={20}/></button></header>
  <div className="figure-picker-loading" role="status" aria-live="polite"><span className="app-route-spinner" aria-hidden="true"/><span>{ui('正在载入图型…')}</span></div>
 </AccessibleDialog>,document.body)
}

export default function FigureTypePicker({value, onChange, coverage}) {
 const [open,setOpen]=useState(false)
 const id=useId(), triggerRef=useRef(null)
 const selected=getFigureType(value)
 const close=()=>setOpen(false)
 return <section className="figure-type-setting" data-focus-setting="figure-type">
  <label htmlFor={`${id}-trigger`}>{ui('图型')}</label>
  <button ref={triggerRef} type="button" id={`${id}-trigger`} className="figure-type-trigger" aria-haspopup="dialog" onPointerEnter={preloadFigureTypeDialog} onFocus={preloadFigureTypeDialog} onClick={()=>setOpen(true)}><Shapes size={18} aria-hidden="true"/><span>{ui(figureTypePath(value))}</span><ChevronDown size={16} aria-hidden="true"/></button>
  <p>{ui(selected?.definition)||(value?ui('这是历史大类，请选择本次要绘制的具体图型。'):ui('请选择具体图型，再在绘图要求中补充内容与布局。'))}</p>
  {open?<Suspense fallback={<FigureTypeDialogLoading onClose={close} returnFocusRef={triggerRef}/>}><FigureTypeDialog value={value} onChange={onChange} onClose={close} returnFocusRef={triggerRef} {...(coverage?{coverage}:{})}/></Suspense>:null}
 </section>
}
