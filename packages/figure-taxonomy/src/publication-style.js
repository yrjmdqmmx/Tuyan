// Journal-inspired colors from https://github.com/nanxstats/ggsci/blob/master/R/palettes.R
// Cell uses the Hallmarks of Cancer illustration. These are visual presets.
const palettes = {
 nature:['#E64B35','#4DBBD5','#00A087','#3C5488','#F39B7F','#8491B4','#91D1C2'],
 science:['#3B4992','#EE0000','#008B45','#631879','#008280','#BB0021','#5F559B'],
 cell:['#165459','#7B0E0F','#5C8F39','#865C38','#9E3F52','#9E7F3B','#2D7A8B'],
 lancet:['#00468B','#ED0000','#42B540','#0099B4','#925E9F','#FDAF91','#AD002A'],
 nejm:['#BC3C29','#0072B5','#E18727','#20854E','#7876B1','#6F99AD','#FFDC91'],
 okabe_ito:['#0072B2','#E69F00','#009E73','#CC79A7','#D55E00','#56B4E9','#F0E442','#000000'],
 tol_bright:['#4477AA','#EE6677','#228833','#CCBB44','#66CCEE','#AA3377','#BBBBBB'],
 tuyan:['#2F6F8F','#E07A3F','#5B9A68','#C44E52','#8172B2','#937860','#DA8BC3','#8C8C8C'],
 viridis:['#440154','#443983','#31688E','#21918C','#35B779','#90D743','#FDE725'],
 grayscale:['#222222','#666666','#999999','#444444','#BBBBBB','#777777','#CCCCCC'],
}
const names = {
 nature:'Nature', science:'Science', cell:'Cell', lancet:'Lancet', nejm:'NEJM',
 okabe_ito:'Okabe-Ito', tol_bright:'Tol Bright', tuyan:'Tuyan', viridis:'Viridis', grayscale:'灰度',
}
// Preserve the original deterministic renderer order, including Cell and
// Okabe-Ito. Clients can render this list without reordering any swatches.
export const PUBLICATION_PALETTES = /* @__PURE__ */ (() => Object.freeze(Object.entries(palettes).map(([id,colors]) =>
 Object.freeze({id, name:names[id], colors:Object.freeze(colors)}))))()
export function normalizePublicationPaletteId(value) {
 if(typeof value!=='string')return null
 const id=value.trim().toLowerCase().replaceAll('-','_')
 return Object.hasOwn(palettes,id) ? id : null
}
export function getPublicationPalette(value) {
 const id=normalizePublicationPaletteId(value)
 return PUBLICATION_PALETTES.find(item=>item.id===id) ?? null
}
const keys=['palette','orientation','showGrid','showValues','title','subtitle','transparent','dpi','widthMm','errorBars','significanceAnnotations']
export function publicationOptions(opt={}, kind, fail=message=>{throw Error(message)}) {
 if(!opt||typeof opt!=='object'||Array.isArray(opt))fail('出版设置必须为对象。')
 const selected=Object.fromEntries(keys.filter(k=>opt[k]!==undefined).map(k=>[k,opt[k]]))
 if(opt.palette!==undefined && opt.palette!=='default'){
  const palette=getPublicationPalette(opt.palette)
  if(!palette)fail('不支持的科研色板。')
  selected.palette=palette.id
  selected.colors=palette.colors
 }
 for(const k of ['showGrid','showValues','transparent'])if(k in selected && typeof opt[k]!=='boolean')fail(k+' 必须为布尔值。')
 for(const k of ['title','subtitle'])if(k in selected && (typeof opt[k]!=='string'||opt[k].length>256))fail(k+' 必须为最多256字的文本。')
 if('dpi' in selected && ![150,200,300,600].includes(opt.dpi))fail('dpi 必须为150、200、300或600。')
 if('widthMm' in selected && !(Number.isFinite(opt.widthMm)&&opt.widthMm>=10&&opt.widthMm<=500))fail('widthMm 需要10至500毫米。')
 if('orientation' in selected && (kind&&kind!=='bar'||!['horizontal','vertical'].includes(opt.orientation)))fail('仅柱图支持 horizontal / vertical 方向。')
 if(kind&&opt.showValues && !['bar','stripplot','scatter','dotplot','line','heatmap','confusion_matrix'].includes(kind))fail('该图型不支持额外数值标签。')
 return selected
}
export function publicationStyle(body, fail) {
 const opt=body.figureData?.options||{}, kind=body.figureTypeId, variants=body.figureVariantIds||[]
 const selected=publicationOptions(opt,kind,fail)
 if(!Object.keys(selected).length&&!variants.length)return null
 const comparative=['bar','boxplot','violin','stripplot']
 if('errorBars' in selected && (!['sd','se','ci95','none'].includes(opt.errorBars)||!comparative.includes(kind)))fail('该图型或误差棒类型不受支持。')
 const rows=body.figureData.rows
 const groupKey=row=>String(kind==='bar'?row.label:row.group??'Data')
 const names=[...new Set(rows.map(groupKey))]
 const grouped=variants.includes('bar.v1')||variants.includes('bar.v2')
 if(variants.length && (kind!=='bar'||!variants.every(v=>['bar.v1','bar.v2','bar.v4'].includes(v))||variants.includes('bar.v1')&&variants.includes('bar.v2')))fail('所选变体尚未验证或不兼容。')
 if(grouped&&!rows.every(r=>typeof r.group==='string'&&r.group.length))fail('分组或堆叠变体需要明确每一行的 group。')
 if(variants.includes('bar.v4') && (!opt.errorBars||opt.errorBars==='none'))fail('误差区间变体需要显式 errorBars。')
 if(variants.includes('bar.v2')&& opt.errorBars && opt.errorBars!=='none')fail('堆叠柱图尚不支持误差传播。')
 const counts=new Map()
 for(const row of rows){const key=JSON.stringify([groupKey(row),grouped?row.group:null]);counts.set(key,(counts.get(key)||0)+1)}
 if(opt.errorBars && opt.errorBars!=='none' && [...counts.values()].some(n=>n<2))fail('估计误差需要每组至少两个原始重复观测。')
 if(grouped && !(opt.errorBars&&opt.errorBars!=='none') && [...counts.values()].some(n=>n>1))fail('重复类别与分组需要明确聚合方式。')
 if('significanceAnnotations' in selected){
  const list=opt.significanceAnnotations
  if(!comparative.includes(kind)||!Array.isArray(list)||list.length>32||grouped||kind==='bar'&&(!opt.errorBars||opt.errorBars==='none')&&names.length!==rows.length)fail('显著性标注需要可唯一定位的比较组，最多32项。')
  for(const pair of list){
   if(!pair||![pair.groupA,pair.groupB].every(x=>names.includes(String(x)))||String(pair.groupA)===String(pair.groupB))fail('显著性比较组不存在或重复。')
   if(pair.pValue!==undefined && !(Number.isFinite(pair.pValue)&&pair.pValue>=0&&pair.pValue<=1))fail('pValue 超出0..1。')
   if(pair.label!==undefined && !(typeof pair.label==='string'&&pair.label.trim()&&pair.label.length<=50))fail('显著性文字无效。')
   if(!pair.label&&pair.pValue===undefined)fail('显著性标注需要实际 pValue 或 label。')
  }
 }
 return selected
}

export const styledBar=`
    horizontal=opt.get('orientation','horizontal')=='horizontal'
    names=list(dict.fromkeys(labels))
    grouped='bar.v1' in d['variants'] or 'bar.v2' in d['variants']
    stacked='bar.v2' in d['variants']
    groups=list(dict.fromkeys(row['group'] for row in r)) if grouped else [None]
    aggregate=opt.get('errorBars','none')!='none'
    categories=names if grouped or aggregate else labels
    observations={}
    if grouped or aggregate:
        for row in r:
            key=(str(row['label']),row['group'] if grouped else None)
            observations.setdefault(key,[]).append(row['value'])
    positive=np.zeros(len(categories));negative=np.zeros(len(categories))
    bar_values=[]
    for j,group in enumerate(groups):
        positions=[];heights=[];errors=[];starts=[]
        for i,label in enumerate(categories):
            subset=observations.get((label,group),[]) if grouped or aggregate else [r[i]['value']]
            if not subset:continue
            val=float(np.mean(subset));heights.append(val)
            positions.append(i if stacked else i+(j-(len(groups)-1)/2)*.8/len(groups))
            starts.append((positive[i] if val>=0 else negative[i]) if stacked else 0)
            if val>=0:positive[i]+=val
            else:negative[i]+=val
            if aggregate:errors.append(uncertainty(subset))
        thickness=.8 if stacked else .8/len(groups)
        args={'color':colors[j%len(colors)],'label':group}
        if horizontal:bars=ax.barh(positions,heights,height=thickness,left=starts,xerr=errors or None,capsize=3,**args)
        else:bars=ax.bar(positions,heights,width=thickness,bottom=starts,yerr=errors or None,capsize=3,**args)
        bar_values.extend(heights)
        if opt.get('showValues'):ax.bar_label(bars,labels=[format(v,'.4g') for v in heights],padding=2)
    if grouped:ax.legend()
    if horizontal:ax.set_yticks(np.arange(len(categories)),categories);ax.invert_yaxis();ax.set_xlabel(unit['value'])
    else:ax.set_xticks(np.arange(len(categories)),categories);ax.set_ylabel(unit['value'])
`
export const uncertaintyCode=`
def uncertainty(values):
    sd=float(np.std(values,ddof=1))
    if opt['errorBars']=='sd':return sd
    se=sd/math.sqrt(len(values))
    if opt['errorBars']=='se':return se
    from scipy.stats import t
    return float(t.ppf(.975,len(values)-1))*se
`
export const finishStyle=`
if opt.get('title'):fig.suptitle(opt['title'])
if opt.get('subtitle'):ax.set_title(opt['subtitle'],loc='left',fontsize=d['plotStyle']['fontSize']*.85)
if 'showGrid' in opt:ax.grid(opt['showGrid']);ax.set_axisbelow(True)
if kind in ['boxplot','violin','stripplot'] and opt.get('errorBars','none')!='none':
    pos=np.arange(len(groups))+(1 if kind in ['boxplot','violin'] else 0)
    ax.errorbar(pos,[np.mean(v) for v in groups],yerr=[uncertainty(v) for v in groups],fmt='o',color=colors[0],capsize=3)
if opt.get('showValues') and kind!='bar':
    if kind=='stripplot':points=[(i,v,v) for i,g in enumerate(groups) for v in g]
    elif kind=='dotplot':points=[(v,i,v) for i,v in enumerate(col('value'))]
    elif kind in ['scatter','line']:points=[(row['x'],row['y'],row['y']) for row in r]
    else:points=[(names_x.index(str(row['column'])),names_y.index(str(row['row'])),row['value']) for row in r]
    for xx,yy,v in points:ax.annotate(format(v,'.4g'),(xx,yy),xytext=(3,3),textcoords='offset points')
for i,pair in enumerate(opt.get('significanceAnnotations',[])):
    horizontal=kind=='bar' and opt.get('orientation','horizontal')=='horizontal'
    names=list(dict.fromkeys(labels)) if kind=='bar' else names
    offset=1 if kind in ['boxplot','violin'] else 0
    a,b=[names.index(str(pair[k]))+offset for k in ['groupA','groupB']]
    if i==0:
        lo,hi=ax.get_xlim() if horizontal else ax.get_ylim()
        step=(hi-lo)*.10
    v=hi+(i+.5)*step
    p=pair.get('pValue',1)
    text=pair.get('label') or ('***' if p<.001 else '**' if p<.01 else '*' if p<.05 else 'ns')
    levels=[v-step*.2,v,v,v-step*.2];positions=[a,a,b,b]
    if horizontal:
        ax.plot(levels,positions,color='black',lw=.9);ax.text(v,(a+b)/2,text,ha='left',va='center');ax.set_xlim(lo,v+step)
    else:
        ax.plot(positions,levels,color='black',lw=.9);ax.text((a+b)/2,v,text,ha='center',va='bottom');ax.set_ylim(lo,v+step)
`
